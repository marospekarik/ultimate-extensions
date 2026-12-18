import { api } from "@/sdk/solid";
import { downloadType } from "./limits.ts";
import { FileAction } from "./refs.ts";

/** Saves a file from a report's folder (a zip, a CSV…) through a `data:` link, which the Android app saves to Downloads. A failed read becomes the app's error notice. */
export async function download(path: string) {
  const { data } = await api.action(FileAction, { path });
  const link = document.createElement("a");
  link.href = `data:${downloadType(path) ?? "application/octet-stream"};base64,${data}`;
  link.download = path.split("/").pop() ?? "download";
  link.click();
}
