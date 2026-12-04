import { randomBytes } from "node:crypto";
import { closeSync, constants, fchmodSync, fstatSync, linkSync, lstatSync, openSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
export function linkOutError(message, code = "LINK_OUT_INVALID") {
  const error = new Error(message);
  error.code = code;
  return error;
}
export function writeLinkFile(path, contents, { trailingNewline = true, overwrite = true } = {}) {
  if (constants.O_NOFOLLOW === void 0) throw new Error("link-out requires a platform with O_NOFOLLOW support");
  try {
    const fd2 = openSync(path, constants.O_WRONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const stat = fstatSync(fd2);
      if (!stat.isFile() || stat.nlink !== 1) throw new Error("link-out must be a regular file with no hard links");
    } finally {
      closeSync(fd2);
    }
    if (!overwrite) throw linkOutError("link-out already exists; choose a path that does not exist");
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  const tmp = join(dirname(path), `.${basename(path)}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`);
  const fd = openSync(tmp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 384);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.nlink !== 1) throw new Error("link-out must be a regular file with no hard links");
    fchmodSync(fd, 384);
    writeFileSync(fd, trailingNewline ? `${contents}
` : contents);
  } catch (error) {
    closeSync(fd);
    unlinkSync(tmp);
    throw error;
  }
  closeSync(fd);
  try {
    if (overwrite) renameSync(tmp, path);
    else linkSync(tmp, path);
  } catch (error) {
    try {
      unlinkSync(tmp);
    } catch {
    }
    if (error.code === "EEXIST") throw linkOutError("link-out already exists; choose a path that does not exist");
    throw error;
  }
  if (!overwrite) unlinkSync(tmp);
}
export function checkLinkOutPath(path, { overwrite = true } = {}) {
  if (typeof path !== "string" || !path.trim()) throw linkOutError("link_out is required: a file path where the secret link is written (mode 0600). Nothing was signed or paid.");
  if (path.includes("\0")) throw linkOutError("link_out is not a valid path. Nothing was signed or paid.");
  const full = resolve(path);
  let parent;
  try {
    parent = statSync(dirname(full));
  } catch {
    throw linkOutError(`link_out: the folder ${dirname(full)} does not exist. Nothing was signed or paid.`);
  }
  if (!parent.isDirectory()) throw linkOutError(`link_out: ${dirname(full)} is not a folder. Nothing was signed or paid.`);
  let existing = null;
  try {
    existing = lstatSync(full);
  } catch (error) {
    if (error.code !== "ENOENT") throw linkOutError(`link_out cannot be used (${error.code ?? "error"}). Nothing was signed or paid.`);
  }
  if (existing) {
    if (existing.isSymbolicLink()) throw linkOutError("link_out must not be a symlink. Nothing was signed or paid.");
    if (!existing.isFile() || existing.nlink !== 1) throw linkOutError("link_out must be a regular file with no hard links. Nothing was signed or paid.");
    if (!overwrite) throw linkOutError("link_out already exists; choose a path that does not exist. Nothing was signed or paid.");
  }
  return full;
}
export function createLinkSink(path, { overwrite = true } = {}) {
  const full = checkLinkOutPath(path, { overwrite });
  let wrote = false;
  let failure = null;
  let known = null;
  const write = (link) => {
    if (typeof link === "string" && link) known = link;
    if (wrote || typeof link !== "string" || !link) return;
    try {
      writeLinkFile(full, link, { overwrite });
      wrote = true;
    } catch (error) {
      failure = error;
    }
  };
  return { path: full, get wrote() {
    return wrote;
  }, get failure() {
    return failure;
  }, get knownLink() {
    return known;
  }, onSent(info) {
    write(info?.link);
  }, finish(link) {
    write(link);
    return wrote;
  }, discard() {
    if (!wrote) return;
    try {
      unlinkSync(full);
      wrote = false;
    } catch {
    }
  } };
}
export function redactLinkSecrets(text, links = []) {
  let out = String(text ?? "");
  for (const link of links) {
    if (typeof link !== "string" || link.length < 8) continue;
    out = out.split(link).join("<redacted link>");
    const hash = link.indexOf("#");
    if (hash !== -1 && link.length - hash > 4) out = out.split(link.slice(hash)).join("#<redacted>");
  }
  return out.replace(/(:\/\/[^\s"'<>#]*)#[^\s"'<>]*/g, "$1#<redacted>").replace(/([?&#]k=)[^&\s"'<>]*/gi, "$1<redacted>");
}
