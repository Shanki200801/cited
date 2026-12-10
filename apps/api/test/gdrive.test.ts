import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createFakeEmbedder } from "../src/embed/fake";
import { drainJobs } from "../src/ingest/worker";
import type { DriveClient, DriveFile } from "../src/sources/driveClient";
import { createGdrive, parseFolderId } from "../src/sources/gdrive";
import { makeApp, signedIn, testConfig } from "./helpers/app";
import { freshDb } from "./helpers/db";
import { fakeParser } from "./helpers/seed";

const FOLDER = "application/vnd.google-apps.folder";
const FID = "folderAAAAAAAAAAAA";
// In-memory Drive: folder shared by alice@x.io.
const tree: Record<string, DriveFile[]> = {};
const files: Record<string, DriveFile & { content?: string }> = {};
function put(f: DriveFile & { content?: string }, parent?: string) {
  files[f.id] = f;
  if (parent) (tree[parent] ??= []).push(f);
}
const fakeDrive: DriveClient = {
  getFile: async (id) => { if (!files[id]) throw new Error("404"); return files[id]!; },
  listChildren: async (id) => tree[id] ?? [],
  download: async (f) => Buffer.from(files[f.id]!.content ?? ""),
};

let db: pg.Pool;
const embedder = createFakeEmbedder();
const config = testConfig({ GOOGLE_SERVICE_ACCOUNT_JSON: JSON.stringify({ client_email: "bot@proj.iam.gserviceaccount.com", private_key: "x" }) });
let app: ReturnType<typeof makeApp>;
const drain = () => drainJobs({ db, parser: fakeParser, embedder, config });

beforeAll(async () => {
  db = await freshDb();
  put({ id: FID, name: "Policies", mimeType: FOLDER, sharingUser: { emailAddress: "Alice@x.io" } });
  put({ id: "sub1aaaaaaaaaa", name: "HR", mimeType: FOLDER }, FID);
  put({ id: "f1", name: "leave.md", mimeType: "text/markdown", md5Checksum: "m1", content: "Annual leave is 24 days." }, FID);
  put({ id: "f2", name: "Handbook", mimeType: "application/vnd.google-apps.document", modifiedTime: "t1", content: "Remote work two days." }, "sub1aaaaaaaaaa");
  put({ id: "f3", name: "photo.png", mimeType: "image/png", md5Checksum: "p" }, FID);
  put({ id: "otherFolderBBBBB", name: "Bob stuff", mimeType: FOLDER, sharingUser: { emailAddress: "bob@x.io" } });
  const gdrive = createGdrive({ db, config, serviceClient: fakeDrive, userClient: () => fakeDrive });
  app = makeApp(db, { parser: fakeParser, embedder, config, gdrive });
});
afterAll(async () => { await db.end(); });

describe("parseFolderId", () => {
  it("accepts links and raw ids", () => {
    expect(parseFolderId("https://drive.google.com/drive/folders/1AbC_def-GHIjkl?usp=sharing")).toBe("1AbC_def-GHIjkl");
    expect(parseFolderId("https://drive.google.com/open?id=1AbC_def-GHIjkl")).toBe("1AbC_def-GHIjkl");
    expect(parseFolderId("not a link")).toBeNull();
  });
});

describe("drive folder sync", () => {
  let sourceId: string;
  it("info exposes the service account address", async () => {
    const a = await signedIn(app, "alice@x.io");
    expect((await a.get("/api/gdrive/info")).body).toMatchObject({ serviceAccountEmail: "bot@proj.iam.gserviceaccount.com", pickerEnabled: false });
  });

  it("connects a folder shared by the user and syncs it recursively", async () => {
    const alice = await (await import("supertest")).default.agent(app);
    await alice.post("/api/auth/login").send({ email: "alice@x.io", password: "password123" });
    const src = await alice.post("/api/sources").send({ kind: "gdrive", name: "x", config: { folderUrl: `https://drive.google.com/drive/folders/${FID}` } });
    expect(src.status).toBe(201);
    expect(src.body.name).toBe("Policies");
    sourceId = src.body.id;
    const sync = await alice.post(`/api/sources/${sourceId}/sync`).send({});
    expect(sync.status).toBe(200);
    expect(sync.body.queued).toBe(2);
    expect(sync.body.skipped).toEqual(["photo.png"]);
    await drain();
    const docs = (await alice.get("/api/documents")).body.map((d: { externalKey: string }) => d.externalKey).sort();
    expect(docs).toEqual(["HR/Handbook.docx", "leave.md"]);

    files.f1!.md5Checksum = "m2"; files.f1!.content = "Annual leave is 26 days.";
    tree[FID] = tree[FID]!.filter((f) => f.id !== "sub1aaaaaaaaaa");
    const again = await alice.post(`/api/sources/${sourceId}/sync`).send({});
    expect(again.body.plan.changed).toEqual(["leave.md"]);
    expect(again.body.plan.missing.map((m: { path: string }) => m.path)).toEqual(["HR/Handbook.docx"]);
    expect(again.body.deleted).toBe(0);
    const confirm = await alice.post(`/api/sources/${sourceId}/sync`).send({ confirmDeletes: true });
    expect(confirm.body.deleted).toBe(1);
  });

  it("refuses a folder the user did not share", async () => {
    const eve = await signedIn(app, "eve@x.io");
    const r = await eve.post("/api/sources").send({ kind: "gdrive", name: "x", config: { folderUrl: "otherFolderBBBBB" } });
    expect(r.status).toBe(403);
  });

  it("refuses a folder already bound to another account", async () => {
    const mallory = await signedIn(app, "mallory@x.io");
    const r = await mallory.post("/api/sources").send({ kind: "gdrive", name: "x", config: { folderUrl: FID } });
    expect(r.status).toBe(409);
  });

  it("another user cannot sync alice's source", async () => {
    const eve = await signedIn(app, "eve3@x.io");
    expect((await eve.post(`/api/sources/${sourceId}/sync`).send({})).status).toBe(404);
  });
});
