export function jsonReplacer(_key, value) {
  return typeof value === "bigint" ? value.toString() : value;
}
export function resultJson(value) {
  return JSON.stringify(value, jsonReplacer, 2);
}
export function jsonLine(value) {
  return JSON.stringify(value, jsonReplacer);
}
export function redactNoteSecrets(text) {
  return String(text ?? "").replace(/#[^\s"'<>]*/g, "#<redacted>").replace(/([?&]k=)[^&\s"'<>]*/gi, "$1<redacted>");
}
