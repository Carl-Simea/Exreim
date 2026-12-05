// Tiny in-memory stand-in for the slice of the MongoDB driver agent C uses.
// Supports: equality (incl. dotted paths), $in, $gt, $gte, $lt, $lte, $ne, $or;
// $set/$unset/$setOnInsert/$inc; unique single-field indexes; sort/limit.
/* eslint-disable @typescript-eslint/no-explicit-any */

type Doc = Record<string, any>;

const get = (d: Doc, path: string) => path.split(".").reduce<any>((o, k) => (o == null ? undefined : o[k]), d);

function matchValue(v: any, cond: any): boolean {
  if (cond && typeof cond === "object" && !Array.isArray(cond) && !(cond instanceof Date)) {
    const ops = Object.keys(cond);
    if (ops.length && ops.every((k) => k.startsWith("$"))) {
      return ops.every((op) => {
        const c = cond[op];
        switch (op) {
          case "$in": return c.some((x: any) => eq(v, x));
          case "$nin": return !c.some((x: any) => eq(v, x));
          case "$ne": return !eq(v, c);
          case "$gt": return v != null && v > c;
          case "$gte": return v != null && v >= c;
          case "$lt": return v != null && v < c;
          case "$lte": return v != null && v <= c;
          case "$exists": return (v !== undefined) === !!c;
          default: throw new Error(`fake-db: unsupported operator ${op}`);
        }
      });
    }
  }
  return eq(v, cond);
}

function eq(a: any, b: any) {
  if (a instanceof Date && b instanceof Date) return a.getTime() === b.getTime();
  return a === b;
}

export function matches(doc: Doc, q: Doc = {}): boolean {
  return Object.entries(q).every(([k, cond]) => {
    if (k === "$or") return (cond as Doc[]).some((sub) => matches(doc, sub));
    if (k === "$and") return (cond as Doc[]).every((sub) => matches(doc, sub));
    return matchValue(get(doc, k), cond);
  });
}

function applyUpdate(doc: Doc, u: Doc, inserting: boolean) {
  for (const [k, v] of Object.entries(u.$set ?? {})) doc[k] = v;
  for (const k of Object.keys(u.$unset ?? {})) delete doc[k];
  for (const [k, v] of Object.entries(u.$inc ?? {})) doc[k] = (doc[k] ?? 0) + (v as number);
  if (inserting) for (const [k, v] of Object.entries(u.$setOnInsert ?? {})) doc[k] = v;
}

function sorter(sort?: Doc) {
  if (!sort) return () => 0;
  const keys = Object.entries(sort);
  return (a: Doc, b: Doc) => {
    for (const [k, dir] of keys) {
      const x = get(a, k);
      const y = get(b, k);
      if (x < y) return -1 * (dir as number);
      if (x > y) return 1 * (dir as number);
    }
    return 0;
  };
}

const clone = <T>(d: T): T => structuredClone(d);

class Cursor {
  private _sort?: Doc;
  private _limit?: number;
  constructor(private rows: Doc[]) {}
  sort(s: Doc) { this._sort = s; return this; }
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
        throw Object.assign(new Error(`E11000 duplicate key ${this.name}.${k}: ${v}`), { code: 11000 });
      }
    }
  }

  async insertOne(d: Doc) {
    const doc = clone(d);
    this.checkUnique(doc);
    this.rows.push(doc);
    return { acknowledged: true, insertedId: doc._id ?? doc.id };
  }

  async insertMany(ds: Doc[]) {
    for (const d of ds) await this.insertOne(d);
    return { acknowledged: true, insertedCount: ds.length };
  }

  async findOne(q: Doc = {}, opts: { sort?: Doc } = {}) {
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
      const doc: Doc = Object.fromEntries(Object.entries(q).filter(([k, v]) => !k.startsWith("$") && (typeof v !== "object" || v === null)));
      applyUpdate(doc, u, true);
      await this.insertOne(doc);
      return { matchedCount: 0, modifiedCount: 0, upsertedCount: 1 };
    }
    return { matchedCount: 0, modifiedCount: 0, upsertedCount: 0 };
  }

  async findOneAndUpdate(q: Doc, u: Doc, opts: { returnDocument?: "before" | "after"; sort?: Doc } = {}) {
    const r = this.rows.filter((d) => matches(d, q)).sort(sorter(opts.sort))[0];
    if (!r) return null;
    const before = clone(r);
    applyUpdate(r, u, false);
    return opts.returnDocument === "after" ? clone(r) : before;
  }

  async deleteMany(q: Doc = {}) {
    const keep = this.rows.filter((d) => !matches(d, q));
    const n = this.rows.length - keep.length;
    this.rows = keep;
    return { deletedCount: n };
  }
}

export class FakeDb {
  cols = new Map<string, FakeCollection>();
  collection(name: string) {
    if (!this.cols.has(name)) this.cols.set(name, new FakeCollection(name));
    return this.cols.get(name)!;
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
    };
  }
}
