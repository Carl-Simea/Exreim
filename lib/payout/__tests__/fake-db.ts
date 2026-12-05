// Tiny in-memory stand-in for the slice of the MongoDB driver agent C uses.
// Supports: equality (incl. dotted paths), $in, $nin, $gt, $gte, $lt, $lte, $ne, $exists, $or, $and;
// $set/$unset/$setOnInsert/$inc/$push; unique single-field indexes; sort/limit.

export type Doc = Record<string, unknown>;
type Cmp = string | number | Date;

const isObj = (v: unknown): v is Doc => !!v && typeof v === "object" && !Array.isArray(v) && !(v instanceof Date);

const get = (d: Doc, path: string): unknown =>
  path.split(".").reduce<unknown>((o, k) => (isObj(o) ? o[k] : undefined), d);

function eq(a: unknown, b: unknown) {
  if (a instanceof Date && b instanceof Date) return a.getTime() === b.getTime();
  return a === b;
}

const comparable = (v: unknown): v is Cmp => typeof v === "string" || typeof v === "number" || v instanceof Date;
const num = (v: Cmp) => (v instanceof Date ? v.getTime() : v);
function cmp(a: unknown, b: unknown, test: (x: number) => boolean) {
  if (!comparable(a) || !comparable(b)) return false;
  const x = num(a);
  const y = num(b);
  return test(x < y ? -1 : x > y ? 1 : 0);
}

function matchValue(v: unknown, cond: unknown): boolean {
  if (isObj(cond)) {
    const ops = Object.keys(cond);
    if (ops.length && ops.every((k) => k.startsWith("$"))) {
      return ops.every((op) => {
        const c = cond[op];
        switch (op) {
          case "$in": return (c as unknown[]).some((x) => eq(v, x));
          case "$nin": return !(c as unknown[]).some((x) => eq(v, x));
          case "$ne": return !eq(v, c);
          case "$gt": return cmp(v, c, (r) => r > 0);
          case "$gte": return cmp(v, c, (r) => r >= 0);
          case "$lt": return cmp(v, c, (r) => r < 0);
          case "$lte": return cmp(v, c, (r) => r <= 0);
          case "$exists": return (v !== undefined) === !!c;
          default: throw new Error(`fake-db: unsupported operator ${op}`);
        }
      });
    }
  }
  return eq(v, cond);
}

export function matches(doc: Doc, q: Doc = {}): boolean {
  return Object.entries(q).every(([k, cond]) => {
    if (k === "$or") return (cond as Doc[]).some((sub) => matches(doc, sub));
    if (k === "$and") return (cond as Doc[]).every((sub) => matches(doc, sub));
    return matchValue(get(doc, k), cond);
  });
}

function setPath(doc: Doc, path: string, v: unknown) {
  const keys = path.split(".");
  let o: Doc = doc;
  for (const k of keys.slice(0, -1)) {
    if (!isObj(o[k])) o[k] = {};
    o = o[k] as Doc;
  }
  o[keys[keys.length - 1]] = v;
}

function applyUpdate(doc: Doc, u: Doc, inserting: boolean) {
  const part = (k: string) => (isObj(u[k]) ? (u[k] as Doc) : {});
  for (const [k, v] of Object.entries(part("$set"))) setPath(doc, k, v);
  for (const k of Object.keys(part("$unset"))) delete doc[k];
  for (const [k, v] of Object.entries(part("$inc"))) doc[k] = ((doc[k] as number) ?? 0) + (v as number);
  for (const [k, v] of Object.entries(part("$push"))) doc[k] = [...((doc[k] as unknown[]) ?? []), v];
  if (inserting) for (const [k, v] of Object.entries(part("$setOnInsert"))) doc[k] = v;
}

function sorter(sort?: Record<string, number>) {
  if (!sort) return () => 0;
  return (a: Doc, b: Doc) => {
    for (const [k, dir] of Object.entries(sort)) {
      const r = cmp(get(a, k), get(b, k), (x) => x !== 0) ? (cmp(get(a, k), get(b, k), (x) => x < 0) ? -1 : 1) : 0;
      if (r) return r * dir;
    }
    return 0;
  };
}

const clone = <T>(d: T): T => structuredClone(d);

class Cursor {
  private _sort?: Record<string, number>;
  private _limit?: number;
  constructor(private rows: Doc[]) {}
  sort(s: Record<string, number>) { this._sort = s; return this; }
  limit(n: number) { this._limit = n; return this; }
  async toArray() {
    let r = [...this.rows].sort(sorter(this._sort));
    if (this._limit != null) r = r.slice(0, this._limit);
    return r.map(clone);
  }
}

export class FakeCollection {
  rows: Doc[] = [];
  unique: string[] = [];
  constructor(public name: string) {}

  async createIndex(spec: Doc, opts: { unique?: boolean } = {}) {
    if (opts.unique) {
      const k = Object.keys(spec)[0];
      if (!this.unique.includes(k)) this.unique.push(k);
    }
    return Object.keys(spec).join("_");
  }

  private checkUnique(doc: Doc, self?: Doc) {
    for (const k of this.unique) {
      const v = get(doc, k);
      if (v === undefined) continue;
      if (this.rows.some((r) => r !== self && get(r, k) === v)) {
        throw Object.assign(new Error(`E11000 duplicate key ${this.name}.${k}: ${String(v)}`), { code: 11000 });
      }
    }
  }

  async insertOne(d: Doc) {
    const doc = clone(d);
    this.checkUnique(doc);
    this.rows.push(doc);
    return { acknowledged: true, insertedId: doc._id ?? doc.id };
  }

  async findOne(q: Doc = {}, opts: { sort?: Record<string, number> } = {}) {
    const r = this.rows.filter((d) => matches(d, q)).sort(sorter(opts.sort))[0];
    return r ? clone(r) : null;
  }

  find(q: Doc = {}) {
    return new Cursor(this.rows.filter((d) => matches(d, q)));
  }

  async countDocuments(q: Doc = {}) {
    return this.rows.filter((d) => matches(d, q)).length;
  }

  async updateOne(q: Doc, u: Doc, opts: { upsert?: boolean } = {}) {
    const r = this.rows.find((d) => matches(d, q));
    if (r) {
      const next = clone(r);
      applyUpdate(next, u, false);
      this.checkUnique(next, r);
      Object.keys(r).forEach((k) => delete r[k]);
      Object.assign(r, next);
      return { matchedCount: 1, modifiedCount: 1, upsertedCount: 0 };
    }
    if (opts.upsert) {
      const doc: Doc = Object.fromEntries(Object.entries(q).filter(([k, v]) => !k.startsWith("$") && !isObj(v)));
      applyUpdate(doc, u, true);
      await this.insertOne(doc);
      return { matchedCount: 0, modifiedCount: 0, upsertedCount: 1 };
    }
    return { matchedCount: 0, modifiedCount: 0, upsertedCount: 0 };
  }

  async findOneAndUpdate(q: Doc, u: Doc, opts: { returnDocument?: "before" | "after"; sort?: Record<string, number> } = {}) {
    const r = this.rows.filter((d) => matches(d, q)).sort(sorter(opts.sort))[0];
    if (!r) return null;
    const before = clone(r);
    applyUpdate(r, u, false);
    return opts.returnDocument === "after" ? clone(r) : before;
  }
}

export class FakeDb {
  cols = new Map<string, FakeCollection>();
  collection(name: string): FakeCollection {
    let c = this.cols.get(name);
    if (!c) {
      c = new FakeCollection(name);
      this.cols.set(name, c);
    }
    return c;
  }
  /** same shape as lib/db collections() */
  collections() {
    const c = (n: string) => this.collection(n);
    return {
      employees: c("employees"),
      transactions: c("transactions"),
      policy: c("policy"),
      decisions: c("decisions"),
      feedback: c("feedback"),
      companies: c("companies"),
      calendar: c("calendar"),
      receipts: c("receipts"),
      messages: c("messages"),
    };
  }
}
