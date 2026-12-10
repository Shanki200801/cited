import { JWT } from "google-auth-library";

export type DriveFile = {
  id: string; name: string; mimeType: string; md5Checksum?: string; modifiedTime?: string; size?: string;
  owners?: { emailAddress?: string }[]; sharingUser?: { emailAddress?: string };
};

export interface DriveClient {
  getFile(id: string): Promise<DriveFile>;
  listChildren(folderId: string): Promise<DriveFile[]>;
  download(file: DriveFile): Promise<Buffer>;
}

export const FOLDER = "application/vnd.google-apps.folder";
/** Google-native types and what we export them as. */
export const EXPORTS: Record<string, { mime: string; ext: string }> = {
  "application/vnd.google-apps.document": { mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", ext: "docx" },
  "application/vnd.google-apps.spreadsheet": { mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", ext: "xlsx" },
  "application/vnd.google-apps.presentation": { mime: "application/vnd.openxmlformats-officedocument.presentationml.presentation", ext: "pptx" },
};

const FIELDS = "id,name,mimeType,md5Checksum,modifiedTime,size,owners(emailAddress),sharingUser(emailAddress)";
const API = "https://www.googleapis.com/drive/v3";

/** Drive REST client authenticated either as our service account or with a user's short-lived token. */
export function createDriveClient(auth: { serviceAccountJson: string } | { accessToken: string }): DriveClient {
  let jwt: JWT | null = null;
  if ("serviceAccountJson" in auth) {
    const sa = JSON.parse(auth.serviceAccountJson);
    jwt = new JWT({ email: sa.client_email, key: sa.private_key, scopes: ["https://www.googleapis.com/auth/drive.readonly"] });
  }
  const headers = async (): Promise<Record<string, string>> =>
    jwt ? { Authorization: `Bearer ${(await jwt.getAccessToken()).token}` } : { Authorization: `Bearer ${(auth as { accessToken: string }).accessToken}` };
  const get = async (url: string) => {
    const res = await fetch(url, { headers: await headers(), signal: AbortSignal.timeout(60_000) });
    if (res.status === 404 || res.status === 403) throw Object.assign(new Error("not accessible"), { status: res.status });
    if (!res.ok) throw new Error(`Drive API ${res.status}`);
    return res;
  };
  return {
    async getFile(id) {
      return (await get(`${API}/files/${encodeURIComponent(id)}?fields=${FIELDS}&supportsAllDrives=true`)).json() as Promise<DriveFile>;
    },
    async listChildren(folderId) {
      const out: DriveFile[] = [];
      let pageToken = "";
      do {
        const q = encodeURIComponent(`'${folderId.replace(/'/g, "")}' in parents and trashed = false`);
        const res = await get(`${API}/files?q=${q}&fields=nextPageToken,files(${FIELDS})&pageSize=1000&supportsAllDrives=true&includeItemsFromAllDrives=true${pageToken ? `&pageToken=${pageToken}` : ""}`);
        const body = (await res.json()) as { files: DriveFile[]; nextPageToken?: string };
        out.push(...body.files);
        pageToken = body.nextPageToken ?? "";
      } while (pageToken);
      return out;
    },
    async download(file) {
      const exp = EXPORTS[file.mimeType];
      const url = exp
        ? `${API}/files/${file.id}/export?mimeType=${encodeURIComponent(exp.mime)}`
        : `${API}/files/${file.id}?alt=media&supportsAllDrives=true`;
      return Buffer.from(await (await get(url)).arrayBuffer());
    },
  };
}
