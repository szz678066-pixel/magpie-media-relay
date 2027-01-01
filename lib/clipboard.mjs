// Windows clipboard write via PowerShell Set-Clipboard over stdin (UTF-8).
// No intermediate EmptyClipboard, no console flash (windowsHide).

export function copyTextToClipboard(text) {
  const s = String(text ?? "");
  const p = Bun.spawnSync([
    "powershell.exe", "-NoProfile", "-STA", "-Command",
    "$OutputEncoding = [Console]::OutputEncoding = [System.Text.Encoding]::UTF8; [Console]::InputEncoding = [System.Text.Encoding]::UTF8; $s = [Console]::In.ReadToEnd(); Set-Clipboard -Value $s",
  ], {
    stdin: Buffer.from(s, "utf8"),
    windowsHide: true,
  });
  if (p.exitCode !== 0) throw new Error("could not write clipboard");
  return { ok: true };
}
