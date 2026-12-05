// In-memory stand-in for the slice of the MongoDB driver this app uses. Used when MONGODB_URI is
// not set, so DEMO_MODE runs with zero keys: lib/db.ts hands this out instead of a real Db and
// seeds it on first use. State lives in the server process (one Next server = one shared db).
//
// Supports: equality (dotted paths, array membership), $in $nin $gt $gte $lt $lte $ne $exists
// $regex $or $and $nor; $set $unset $setOnInsert $inc $push $addToSet $pull $max $min;
// projection, sort, skip, limit, next, async iteration; unique single-field indexes; a small
// aggregate ($match $group $sort $limit $skip $project, $sum $avg $max $min $first $last $count,
// $cond $eq $ne $gte $gt $lte $lt $dateTrunc). watch() throws so callers fall back to polling.
import { ObjectId } from "mongodb";

export type Doc = Record<string, unknown>;

// structuredClone drops class prototypes (ObjectId would turn into a plain object)
function clone<T>(v: T): T {
  if (v instanceof ObjectId) return v;
  if (v instanceof Date) return new Date(v.getTime()) as T;
  if (v instanceof RegExp) return v;
  if (Array.isArray(v)) return v.map(clone) as T;
  if (v && typeof v === "object") {
    if (Buffer.isBuffer(v)) return Buffer.from(v) as T;
    const out: Doc = {};
    for (const [k, x] of Object.entries(v)) out[k] = clone(x);
    return out as T;
  }
  return v;
}

const isObj = (v: unknown): v is Doc =>
  !!v && typeof v === "object" && !Array.isArray(v) && !(v instanceof Date) && !(v instanceof ObjectId) && !(v instanceof RegExp);

const get = (d: unknown, path: string): unknown =>
  path.split(".").reduce<unknown>((o, k) => {
    if (Array.isArray(o) && !/^\d+$/.test(k)) return o.map((x) => (isObj(x) ? x[k] : undefined)).flat();
    return isObj(o) || Array.isArray(o) ? (o as Doc)[k] : undefined;
  }, d);

const key = (v: unknown): unknown =>
  v instanceof Date ? v.getTime() : v instanceof ObjectId ? v.toHexString() : v;

function eq(a: unknown, b: unknown): boolean {
  const x = key(a);
  const y = key(b);
  if (x === y) return true;
  if (isObj(x) && isObj(y)) return JSON.stringify(x) === JSON.stringify(y);
  return false;
}

function order(a: unknown, b: unknown): number | null {
  const x = key(a);
  const y = key(b);
  if (x == null || y == null) return null;
  if (typeof x !== typeof y) return null;
  if (typeof x !== "string" && typeof x !== "number" && typeof x !== "boolean") return null;
  return x < y ? -1 : x > y ? 1 : 0;
}

const cmp = (a: unknown, b: unknown, test: (r: number) => boolean) => {
  const vals = Array.isArray(a) ? a : [a];
  return vals.some((v) => {
    const r = order(v, b);
    return r !== null && test(r);
  });
};

function eqOrHas(v: unknown, c: unknown) {
  if (Array.isArray(v) && !Array.isArray(c)) return v.some((x) => eq(x, c));
  return eq(v, c);
}

function matchValue(v: unknown, cond: unknown): boolean {
  if (cond instanceof RegExp) return typeof v === "string" && cond.test(v);
  if (isObj(cond)) {
    const ops = Object.keys(cond);
    if (ops.length && ops.every((k) => k.startsWith("$"))) {
      return ops.every((op) => {
        const c = cond[op];
        switch (op) {
          case "$in": return (c as unknown[]).some((x) => (x instanceof RegExp ? matchValue(v, x) : eqOrHas(v, x)));
          case "$nin": return !(c as unknown[]).some((x) => eqOrHas(v, x));
          case "$ne": return !eqOrHas(v, c);
          case "$eq": return eqOrHas(v, c);
          case "$gt": return cmp(v, c, (r) => r > 0);
          case "$gte": return cmp(v, c, (r) => r >= 0);
          case "$lt": return cmp(v, c, (r) => r < 0);
          case "$lte": return cmp(v, c, (r) => r <= 0);
          case "$exists": return (v !== undefined) === !!c;
          case "$regex": return typeof v === "string" && new RegExp(c as string, (cond.$options as string) ?? "").test(v);
          case "$options": return true;
          case "$size": return Array.isArray(v) && v.length === c;
          case "$elemMatch": return Array.isArray(v) && v.some((x) => (isObj(x) ? matches(x, c as Doc) : matchValue(x, c)));
          case "$not": return !matchValue(v, c);
          default: throw new Error(`memdb: unsupported operator ${op}`);
        }
      });
    }
  }
  return eqOrHas(v, cond);
}

export function matches(doc: Doc, q: Doc = {}): boolean {
  return Object.entries(q).every(([k, cond]) => {
    if (k === "$or") return (cond as Doc[]).some((sub) => matches(doc, sub));
    if (k === "$and") return (cond as Doc[]).every((sub) => matches(doc, sub));
    if (k === "$nor") return !(cond as Doc[]).some((sub) => matches(doc, sub));
    return matchValue(get(doc, k), cond);
  });
}

function setPath(doc: Doc, path: string, v: unknown) {
  const keys = path.split(".");
  let o: Doc = doc;
  for (const k of keys.slice(0, -1)) {
    if (!isObj(o[k]) && !Array.isArray(o[k])) o[k] = {};
    o = o[k] as Doc;
  }
  o[keys[keys.length - 1]] = v;
}

function unsetPath(doc: Doc, path: string) {
  const keys = path.split(".");
  let o: unknown = doc;
  for (const k of keys.slice(0, -1)) o = isObj(o) ? o[k] : undefined;
  if (isObj(o)) delete o[keys[keys.length - 1]];
}

function applyUpdate(doc: Doc, u: Doc, inserting: boolean) {
  if (!Object.keys(u).some((k) => k.startsWith("$"))) {
    // replacement-style update
    const id = doc._id;
    Object.keys(doc).forEach((k) => delete doc[k]);
    Object.assign(doc, clone(u), { _id: id });
    return;
  }
  const part = (k: string) => (isObj(u[k]) ? (u[k] as Doc) : {});
  for (const [k, v] of Object.entries(part("$set"))) setPath(doc, k, clone(v));
  for (const k of Object.keys(part("$unset"))) unsetPath(doc, k);
  for (const [k, v] of Object.entries(part("$inc"))) setPath(doc, k, ((get(doc, k) as number) ?? 0) + (v as number));
  for (const [k, v] of Object.entries(part("$max"))) { const cur = get(doc, k); if (cur === undefined || (order(v, cur) ?? 0) > 0) setPath(doc, k, v); }
  for (const [k, v] of Object.entries(part("$min"))) { const cur = get(doc, k); if (cur === undefined || (order(v, cur) ?? 0) < 0) setPath(doc, k, v); }
  for (const [k, v] of Object.entries(part("$push"))) {
    const arr = [...((get(doc, k) as unknown[]) ?? [])];
    if (isObj(v) && "$each" in v) {
      arr.push(...(v.$each as unknown[]));
      const slice = v.$slice as number | undefined;
      setPath(doc, k, slice == null ? arr : slice < 0 ? arr.slice(slice) : arr.slice(0, slice));
    } else setPath(doc, k, [...arr, v]);
  }
  for (const [k, v] of Object.entries(part("$addToSet"))) {
    const arr = [...((get(doc, k) as unknown[]) ?? [])];
    const items = isObj(v) && "$each" in v ? (v.$each as unknown[]) : [v];
    for (const it of items) if (!arr.some((x) => eq(x, it))) arr.push(it);
    setPath(doc, k, arr);
  }
  for (const [k, v] of Object.entries(part("$pull"))) {
    const arr = (get(doc, k) as unknown[]) ?? [];
    setPath(doc, k, arr.filter((x) => !(isObj(v) && isObj(x) ? matches(x, v) : matchValue(x, v))));
  }
  if (inserting) for (const [k, v] of Object.entries(part("$setOnInsert"))) setPath(doc, k, clone(v));
}

type Sort = Record<string, 1 | -1 | number>;
function sorter(sort?: Sort) {
  if (!sort) return () => 0;
  return (a: Doc, b: Doc) => {
    for (const [k, dir] of Object.entries(sort)) {
      const av = get(a, k);
      const bv = get(b, k);
      let r = order(av, bv);
      if (r === null) r = av == null && bv != null ? -1 : bv == null && av != null ? 1 : 0;
      if (r) return r * (dir as number);
    }
    return 0;
  };
}

function project(doc: Doc, proj?: Doc): Doc {
  const d = clone(doc);
  if (!proj) return d;
  const entries = Object.entries(proj);
  const includes = entries.filter(([k, v]) => k !== "_id" && v && typeof v !== "object");
  if (includes.length) {
    const out: Doc = {};
    if (proj._id !== 0 && proj._id !== false) out._id = d._id;
    for (const [k] of includes) {
      const v = get(d, k);
      if (v !== undefined) setPath(out, k, v);
    }
    return out;
  }
  for (const [k, v] of entries) if (!v) unsetPath(d, k);
  return d;
}

type FindOpts = { projection?: Doc; sort?: Sort; limit?: number; skip?: number };

export class MemCursor<T = Doc> {
  private _sort?: Sort;
  private _limit?: number;
  private _skip = 0;
  private _proj?: Doc;
  private _i = 0;
  private _buf?: Doc[];
  constructor(private source: () => Doc[], opts: FindOpts = {}) {
    this._sort = opts.sort;
    this._limit = opts.limit;
    this._skip = opts.skip ?? 0;
    this._proj = opts.projection;
  }
  sort(s: Sort | string, dir?: number) { this._sort = typeof s === "string" ? { [s]: dir ?? 1 } : s; return this; }
  limit(n: number) { this._limit = n || undefined; return this; }
  skip(n: number) { this._skip = n; return this; }
  project(p: Doc) { this._proj = p; return this; }
  batchSize() { return this; }
  maxTimeMS() { return this; }
  private rows(): Doc[] {
    let r = [...this.source()].sort(sorter(this._sort)).slice(this._skip);
    if (this._limit != null) r = r.slice(0, this._limit);
    return r.map((d) => project(d, this._proj));
  }
  async toArray(): Promise<T[]> { return this.rows() as T[]; }
  async next(): Promise<T | null> {
    this._buf ??= this.rows();
    return (this._buf[this._i++] as T) ?? null;
  }
  async hasNext() { this._buf ??= this.rows(); return this._i < this._buf.length; }
  async close() {}
  async *[Symbol.asyncIterator]() { for (const r of this.rows()) yield r as T; }
}

// ---------- aggregate ----------

function evalExpr(doc: Doc, e: unknown): unknown {
  if (typeof e === "string" && e.startsWith("$")) return get(doc, e.slice(1));
  if (Array.isArray(e)) return e.map((x) => evalExpr(doc, x));
  if (isObj(e)) {
    const [op] = Object.keys(e);
    if (op?.startsWith("$")) {
      const a = e[op];
      const args = Array.isArray(a) ? a.map((x) => evalExpr(doc, x)) : [evalExpr(doc, a)];
      switch (op) {
        case "$cond": {
          const [c, t, f] = Array.isArray(a) ? a : [(a as Doc).if, (a as Doc).then, (a as Doc).else];
          return evalExpr(doc, c) ? evalExpr(doc, t) : evalExpr(doc, f);
        }
        case "$eq": return eq(args[0], args[1]);
        case "$ne": return !eq(args[0], args[1]);
        case "$gt": return (order(args[0], args[1]) ?? -2) > 0;
        case "$gte": return (order(args[0], args[1]) ?? -2) >= 0;
        case "$lt": return (order(args[0], args[1]) ?? 2) < 0;
        case "$lte": return (order(args[0], args[1]) ?? 2) <= 0;
        case "$and": return args.every(Boolean);
        case "$or": return args.some(Boolean);
        case "$not": return !args[0];
        case "$add": return args.reduce((s: number, x) => s + Number(x ?? 0), 0);
        case "$subtract": return Number(args[0] ?? 0) - Number(args[1] ?? 0);
        case "$multiply": return args.reduce((s: number, x) => s * Number(x ?? 0), 1);
        case "$divide": return Number(args[0] ?? 0) / Number(args[1] || 1);
        case "$ifNull": return args[0] ?? args[1];
        case "$toLower": return String(args[0] ?? "").toLowerCase();
        case "$substr": case "$substrCP": return String(args[0] ?? "").substr(Number(args[1]), Number(args[2]));
        case "$size": return Array.isArray(args[0]) ? args[0].length : 0;
        case "$round": { const p = 10 ** Number(args[1] ?? 0); return Math.round(Number(args[0]) * p) / p; }
        case "$dateTrunc": {
          const o = a as Doc;
          const d = new Date(evalExpr(doc, o.date) as string | Date);
          const unit = o.unit as string;
          if (unit === "hour") d.setUTCMinutes(0, 0, 0);
          else if (unit === "day") d.setUTCHours(0, 0, 0, 0);
          else if (unit === "minute") d.setUTCSeconds(0, 0);
          return d;
        }
        case "$dateToString": {
          const o = a as Doc;
          const d = new Date(evalExpr(doc, o.date) as string | Date);
          return (o.format as string)?.includes("%H") ? d.toISOString().slice(0, 13) : d.toISOString().slice(0, 10);
        }
        default: throw new Error(`memdb: unsupported expression ${op}`);
      }
    }
    return Object.fromEntries(Object.entries(e).map(([k, v]) => [k, evalExpr(doc, v)]));
  }
  return e;
}

function group(rows: Doc[], spec: Doc): Doc[] {
  const buckets = new Map<string, { id: unknown; docs: Doc[] }>();
  for (const r of rows) {
    const id = evalExpr(r, spec._id);
    const k = JSON.stringify(key(id) ?? null);
    if (!buckets.has(k)) buckets.set(k, { id, docs: [] });
    buckets.get(k)!.docs.push(r);
  }
  return [...buckets.values()].map(({ id, docs }) => {
    const out: Doc = { _id: id ?? null };
    for (const [field, acc] of Object.entries(spec)) {
      if (field === "_id") continue;
      const [op] = Object.keys(acc as Doc);
      const ex = (acc as Doc)[op];
      const vals = docs.map((d) => evalExpr(d, ex));
      const nums = vals.filter((v): v is number => typeof v === "number");
      switch (op) {
        case "$sum": out[field] = nums.reduce((s, x) => s + x, 0); break;
        case "$avg": out[field] = nums.length ? nums.reduce((s, x) => s + x, 0) / nums.length : null; break;
        case "$max": out[field] = vals.reduce((m, v) => (m === undefined || (order(v, m) ?? 0) > 0 ? v : m), undefined); break;
        case "$min": out[field] = vals.reduce((m, v) => (m === undefined || (order(v, m) ?? 0) < 0 ? v : m), undefined); break;
        case "$first": out[field] = vals[0]; break;
        case "$last": out[field] = vals[vals.length - 1]; break;
        case "$push": out[field] = vals; break;
        case "$addToSet": out[field] = vals.filter((v, i) => vals.findIndex((x) => eq(x, v)) === i); break;
        case "$count": out[field] = docs.length; break;
        default: throw new Error(`memdb: unsupported accumulator ${op}`);
      }
    }
    return out;
  });
}

function runPipeline(rows: Doc[], pipeline: Doc[]): Doc[] {
  let r = rows.map((d) => clone(d));
  for (const stage of pipeline) {
    const [op] = Object.keys(stage);
    const s = stage[op];
    switch (op) {
      case "$match": r = r.filter((d) => matches(d, s as Doc)); break;
      case "$group": r = group(r, s as Doc); break;
      case "$sort": r.sort(sorter(s as Sort)); break;
      case "$limit": r = r.slice(0, s as number); break;
      case "$skip": r = r.slice(s as number); break;
      case "$count": r = [{ [s as string]: r.length }]; break;
      case "$unwind": {
        const path = (typeof s === "string" ? s : (s as Doc).path as string).slice(1);
        r = r.flatMap((d) => {
          const v = get(d, path);
          return Array.isArray(v) ? v.map((x) => { const c = clone(d); setPath(c, path, x); return c; }) : [];
        });
        break;
      }
      case "$project": case "$addFields": case "$set": {
        const spec = s as Doc;
        r = r.map((d) => {
          const simple = Object.values(spec).every((v) => v === 0 || v === 1 || v === true || v === false);
          if (op === "$project" && simple) return project(d, spec);
          const out: Doc = op === "$project" ? { _id: d._id } : d;
          for (const [k, v] of Object.entries(spec)) {
            if (v === 0 || v === false) unsetPath(out, k);
            else if (v === 1 || v === true) setPath(out, k, get(d, k));
            else setPath(out, k, evalExpr(d, v));
          }
          return out;
        });
        break;
      }
      default: throw new Error(`memdb: unsupported stage ${op}`);
    }
  }
  return r;
}

// ---------- collection / db ----------

export class MemCollection<T = Doc> {
  rows: Doc[] = [];
  unique: string[] = [];
  constructor(public collectionName: string) {}

  async createIndex(spec: Doc, opts: { unique?: boolean } = {}) {
    if (opts.unique && Object.keys(spec).length === 1) {
      const k = Object.keys(spec)[0];
      if (!this.unique.includes(k)) this.unique.push(k);
    }
    return Object.keys(spec).join("_");
  }
  async createIndexes(specs: { key: Doc; unique?: boolean }[]) {
    for (const s of specs) await this.createIndex(s.key, s);
    return [];
  }
  async indexes() { return []; }

  private checkUnique(doc: Doc, self?: Doc) {
    for (const k of ["_id", ...this.unique]) {
      const v = get(doc, k);
      if (v === undefined) continue;
      if (this.rows.some((r) => r !== self && eq(get(r, k), v))) {
        throw Object.assign(new Error(`E11000 duplicate key error collection: ${this.collectionName} index: ${k}`), { code: 11000 });
      }
    }
  }

  async insertOne(d: T | Doc) {
    const doc = clone(d as Doc);
    doc._id ??= new ObjectId();
    this.checkUnique(doc);
    this.rows.push(doc);
    (d as Doc)._id ??= doc._id;
    return { acknowledged: true, insertedId: doc._id };
  }
  async insertMany(ds: (T | Doc)[]) {
    const ids: Record<number, unknown> = {};
    for (const [i, d] of ds.entries()) ids[i] = (await this.insertOne(d)).insertedId;
    return { acknowledged: true, insertedCount: ds.length, insertedIds: ids };
  }

  async findOne(q: Doc = {}, opts: FindOpts = {}): Promise<T | null> {
    const r = this.rows.filter((d) => matches(d, q)).sort(sorter(opts.sort))[0];
    return r ? (project(r, opts.projection) as T) : null;
  }
  find(q: Doc = {}, opts: FindOpts = {}) {
    return new MemCursor<T>(() => this.rows.filter((d) => matches(d, q)), opts);
  }
  async countDocuments(q: Doc = {}) { return this.rows.filter((d) => matches(d, q)).length; }
  async estimatedDocumentCount() { return this.rows.length; }
  async distinct(field: string, q: Doc = {}) {
    const out: unknown[] = [];
    for (const d of this.rows.filter((r) => matches(r, q))) {
      const v = get(d, field);
      for (const x of Array.isArray(v) ? v : [v]) if (x !== undefined && !out.some((y) => eq(x, y))) out.push(x);
    }
    return out;
  }

  private upsertDoc(q: Doc, u: Doc) {
    const doc: Doc = {};
    for (const [k, v] of Object.entries(q)) if (!k.startsWith("$") && !(isObj(v) && Object.keys(v).some((x) => x.startsWith("$")))) setPath(doc, k, v);
    applyUpdate(doc, u, true);
    return doc;
  }

  async updateOne(q: Doc, u: Doc, opts: { upsert?: boolean } = {}) {
    const r = this.rows.find((d) => matches(d, q));
    if (r) {
      const next = clone(r);
      applyUpdate(next, u, false);
      this.checkUnique(next, r);
      Object.keys(r).forEach((k) => delete r[k]);
      Object.assign(r, next);
      return { acknowledged: true, matchedCount: 1, modifiedCount: 1, upsertedCount: 0, upsertedId: null };
    }
    if (opts.upsert) {
      const { insertedId } = await this.insertOne(this.upsertDoc(q, u));
      return { acknowledged: true, matchedCount: 0, modifiedCount: 0, upsertedCount: 1, upsertedId: insertedId };
    }
    return { acknowledged: true, matchedCount: 0, modifiedCount: 0, upsertedCount: 0, upsertedId: null };
  }
  async updateMany(q: Doc, u: Doc, opts: { upsert?: boolean } = {}) {
    const hit = this.rows.filter((d) => matches(d, q));
    for (const r of hit) applyUpdate(r, u, false);
    if (!hit.length && opts.upsert) return this.updateOne(q, u, opts);
    return { acknowledged: true, matchedCount: hit.length, modifiedCount: hit.length, upsertedCount: 0, upsertedId: null };
  }
  async replaceOne(q: Doc, doc: Doc, opts: { upsert?: boolean } = {}) {
    const i = this.rows.findIndex((d) => matches(d, q));
    if (i >= 0) {
      const next = { ...clone(doc), _id: this.rows[i]._id };
      this.checkUnique(next, this.rows[i]);
      this.rows[i] = next;
      return { acknowledged: true, matchedCount: 1, modifiedCount: 1, upsertedCount: 0, upsertedId: null };
    }
    if (opts.upsert) {
      const { insertedId } = await this.insertOne({ ...this.upsertDoc(q, {}), ...doc });
      return { acknowledged: true, matchedCount: 0, modifiedCount: 0, upsertedCount: 1, upsertedId: insertedId };
    }
    return { acknowledged: true, matchedCount: 0, modifiedCount: 0, upsertedCount: 0, upsertedId: null };
  }
  async findOneAndUpdate(q: Doc, u: Doc, opts: { returnDocument?: "before" | "after"; sort?: Sort; upsert?: boolean; projection?: Doc; includeResultMetadata?: boolean } = {}) {
    const r = this.rows.filter((d) => matches(d, q)).sort(sorter(opts.sort))[0];
    let out: Doc | null;
    if (!r) {
      if (!opts.upsert) out = null;
      else {
        const doc = this.upsertDoc(q, u);
        await this.insertOne(doc);
        out = opts.returnDocument === "after" ? project(doc, opts.projection) : null;
      }
    } else {
      const before = clone(r);
      applyUpdate(r, u, false);
      out = project(opts.returnDocument === "after" ? r : before, opts.projection);
    }
    return (opts.includeResultMetadata ? { value: out, ok: 1 } : out) as T | null;
  }
  async findOneAndReplace(q: Doc, doc: Doc, opts: { returnDocument?: "before" | "after"; upsert?: boolean } = {}) {
    const before = await this.findOne(q);
    await this.replaceOne(q, doc, opts);
    return opts.returnDocument === "after" ? this.findOne(q) : before;
  }
  async findOneAndDelete(q: Doc) {
    const i = this.rows.findIndex((d) => matches(d, q));
    return i >= 0 ? (this.rows.splice(i, 1)[0] as T) : null;
  }
  async deleteOne(q: Doc = {}) {
    const i = this.rows.findIndex((d) => matches(d, q));
    if (i >= 0) this.rows.splice(i, 1);
    return { acknowledged: true, deletedCount: i >= 0 ? 1 : 0 };
  }
  async deleteMany(q: Doc = {}) {
    const before = this.rows.length;
    this.rows = this.rows.filter((d) => !matches(d, q));
    return { acknowledged: true, deletedCount: before - this.rows.length };
  }
  async bulkWrite(ops: Doc[]) {
    let n = 0;
    for (const op of ops) {
      const [kind] = Object.keys(op);
      const a = op[kind] as Doc;
      if (kind === "insertOne") await this.insertOne(a.document as Doc);
      else if (kind === "updateOne") await this.updateOne(a.filter as Doc, a.update as Doc, a as { upsert?: boolean });
      else if (kind === "updateMany") await this.updateMany(a.filter as Doc, a.update as Doc, a as { upsert?: boolean });
      else if (kind === "replaceOne") await this.replaceOne(a.filter as Doc, a.replacement as Doc, a as { upsert?: boolean });
      else if (kind === "deleteOne") await this.deleteOne(a.filter as Doc);
      else if (kind === "deleteMany") await this.deleteMany(a.filter as Doc);
      n++;
    }
    return { ok: 1, insertedCount: 0, matchedCount: n, modifiedCount: n, deletedCount: 0, upsertedCount: 0 };
  }
  aggregate<R = Doc>(pipeline: Doc[] = []) {
    return new MemCursor<R>(() => runPipeline(this.rows, pipeline));
  }
  watch(): never { throw new Error("memdb: change streams not supported (in-memory db)"); }
  async drop() { this.rows = []; return true; }
}

export class MemDb {
  readonly databaseName = "reimburse-memory";
  private cols = new Map<string, MemCollection>();
  collection<T = Doc>(name: string): MemCollection<T> {
    let c = this.cols.get(name);
    if (!c) {
      c = new MemCollection(name);
      this.cols.set(name, c);
    }
    return c as unknown as MemCollection<T>;
  }
  async createCollection(name: string) { return this.collection(name); }
  listCollections(filter: Doc = {}) {
    return new MemCursor(() => [...this.cols.keys()].map((name) => ({ name, type: "collection" })).filter((d) => matches(d, filter)));
  }
  async dropCollection(name: string) { this.cols.delete(name); return true; }
  async dropDatabase() { this.cols.clear(); return true; }
  watch(): never { throw new Error("memdb: change streams not supported (in-memory db)"); }
  async command() { return { ok: 1 }; }
  admin() { return { ping: async () => ({ ok: 1 }), command: async () => ({ ok: 1 }) }; }
}
