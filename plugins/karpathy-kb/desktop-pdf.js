import { open, realpath } from "node:fs/promises";
import path from "node:path";

const selectPdf = "请点击「＋ → 文件」选择一份本地 PDF，勿粘贴路径。";

// Desktop turns a file picker selection into a reference, not a FileBlock.
// A command string alone is never authority to read a local path. Only the
// submitting composer can confirm its matching reference via the owner route.
export class DesktopPdfs {
  pending = new Map();

  confirm(sessionId, reference) {
    const entry = this.pending.get(sessionId);
    if (!entry || entry.reference !== reference) return false;
    entry.finish(true);
    return true;
  }

  clear() {
    for (const entry of this.pending.values()) entry.finish(false);
  }

  async take(sessionId, reference, signal) {
    const file = localPdf(reference);
    if (!sessionId || !file || this.pending.has(sessionId)) throw new Error(selectPdf);
    signal?.throwIfAborted();
    const approved = await new Promise(resolve => {
      const finish = ok => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", cancel);
        this.pending.delete(sessionId);
        resolve(ok);
      };
      const cancel = () => finish(false);
      const timer = setTimeout(cancel, 4500);
      this.pending.set(sessionId, { reference, finish });
      signal?.addEventListener("abort", cancel, { once: true });
    });
    signal?.throwIfAborted();
    if (!approved) throw new Error(selectPdf);
    try {
      return await readPdf(file, signal);
    } catch {
      throw new Error("无法读取该 PDF。请选择有效的本地 PDF 原件，或从图书馆上传。");
    }
  }
}

function localPdf(ref) {
  const match = /^@(?:"([^"]+)"|([^\s"]+))$/u.exec(ref);
  const file = match?.[1] ?? match?.[2];
  if (!file || !path.isAbsolute(file) || !/\.pdf$/i.test(file)) return;
  const root = path.parse(file).root;
  if (process.platform === "win32" && !/^[a-z]:[\\/]$/i.test(root)) return;
  if (/^[\\/]{2}|[\x00-\x1f\x7f]|credentials?|api[_ -]?key|secret/i.test(file)) return;
  if (file.slice(root.length).split(/[\\/]/).some(part =>
    !part || /^\./.test(part) || /[.: ]$|[:*?<>|]/.test(part) || /^(?:con|prn|aux|nul|com\d|lpt\d)\./i.test(part))) return;
  return path.resolve(file);
}

async function readPdf(file, signal) {
  if (path.relative(await realpath(file), file) !== "") throw new Error();
  const handle = await open(file, "r");
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.nlink !== 1 || !stat.size || stat.size > 128 * 1024 * 1024) throw new Error();
    const prefix = Buffer.alloc(Math.min(1024, stat.size));
    const { bytesRead } = await handle.read(prefix, 0, prefix.length, 0);
    if (!prefix.subarray(0, bytesRead).includes("%PDF-")) throw new Error();
    const bytes = await handle.readFile({ signal });
    if (bytes.length !== stat.size) throw new Error();
    return { name: path.basename(file), blob: new Blob([bytes], { type: "application/pdf" }) };
  } finally {
    await handle.close();
  }
}
