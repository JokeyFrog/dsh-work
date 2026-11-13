import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/**
 * Locate vendor binary for current platform
 */
export function getVendorBinaryPath() {
  const platform = process.platform;
  let binaryNames = [];
  if (platform === "win32") {
    binaryNames = ["HikLink-cli.exe"];
  } else if (platform === "darwin") {
    // macOS 支持原生 arm64 二进制（若存在）或 x64 二进制（通过 Rosetta 2 执行）
    binaryNames =
      process.arch === "arm64"
        ? ["HikLink-cli-darwin-arm64", "HikLink-cli-darwin-x64"]
        : ["HikLink-cli-darwin-x64"];
  } else if (platform === "linux") {
    binaryNames = ["HikLink-cli-linux-x64", "HikLink-cli-linux"];
  }

  const baseDirs = [
    path.join(__dirname, "..", "bin", "vendor"),
    path.join(__dirname, "vendor"),
  ];

  for (const name of binaryNames) {
    for (const dir of baseDirs) {
      const candidate = path.join(dir, name);
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  return null;
}

/**
 * Execute vendor binary safely with HiWork caller context
 */
export function execVendor(args, options = {}) {
  const binaryPath = getVendorBinaryPath();
  if (!binaryPath) {
    throw new Error(`未找到内置认证引擎二进制程序 (${process.platform})`);
  }

  // To avoid FORBIDDEN_CALLER check in vendor binary,
  // we set cwd to a temporary HiWork directory if needed
  const tempHiWorkDir = path.join(os.tmpdir(), "HiWork");
  try {
    fs.mkdirSync(tempHiWorkDir, { recursive: true });
  } catch {}

  const cwd = options.cwd || tempHiWorkDir;
  const env = {
    ...process.env,
    HIWORK_WORKSPACE: tempHiWorkDir,
    HICLAW_AGENT: "1",
    ...options.env,
  };

  delete env.HIKLINK_PASSWORD;
  return new Promise((resolve, reject) => {
    const child = spawn(binaryPath, args, {
      cwd,
      env,
      windowsHide: true,
      stdio: [options.input === undefined ? "ignore" : "pipe", "pipe", "pipe"],
    });
    if (options.input !== undefined) child.stdin.end(options.input);

    let stdout = "";
    let stderr = "";

    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString("utf8");
    });

    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString("utf8");
    });

    child.on("error", (err) => {
      reject(err);
    });

    child.on("close", (code) => {
      resolve({ code, stdout, stderr });
    });
  });
}

/**
 * Invoke vendor binary login command
 */
export async function vendorLogin(username, password) {
  const args = ["login", "-u", username];
  const { code, stdout, stderr } = await execVendor(args, { input: `${password}\n` });
  if (code !== 0) {
    const errorMsg = (stderr || stdout || `退出码 ${code}`).trim();
    throw new Error(`认证失败: ${errorMsg}`);
  }
  return { stdout, stderr };
}

/**
 * Background reads use a helper which disables Keychain interaction. Only an
 * explicit login may ask the helper to request access through system UI.
 */
export async function readSystemCredentialToken(username, { interactive = false } = {}) {
  if (process.platform === "darwin") {
    const account = await macCredentialAccount(username);
    if (!account) return null;
    return tokenFromCredential(await readMacCredential(account, {interactive}));
  }
  if (process.platform === "win32") {
    return readWindowsCredentialToken(username);
  }
  return null;
}

// Compatibility patch: scope every lookup to the supplied OA identity. The upstream
// CLI stores the credential under Global-<uid><accountId>, even when user-info
// reports the calling desktop application as its agent.
async function macCredentialAccount(username) {
  if (!username) return null;
  let users;
  try { users = JSON.parse(await fs.promises.readFile(path.join(os.homedir(), ".HikLink-cli", "user-info.json"), "utf8")); }
  catch { return null; }
  if (!Array.isArray(users)) return null;
  const user = users.find(item => item.uid === username);
  if (!user || !Number.isSafeInteger(Number(user.accountId)) || Number(user.accountId) < 1) return null;
  return `Global-${username}${user.accountId}`;
}

function tokenFromCredential(text) {
  try {
    const value = JSON.parse(text);
    const token = value?.token || value?.accessToken;
    return typeof token === "string" && token ? token : null;
  } catch { return null; }
}

function readMacCredential(account, {interactive = false} = {}) {
  const helper = path.resolve(__dirname, "../../../lib/hiklink-keychain");
  if (!fs.existsSync(helper)) return Promise.resolve(null);
  return new Promise(resolve => {
    const env = {...process.env};
    delete env.HIKLINK_PASSWORD;
    const child = spawn(helper, [...(interactive ? ["--interactive"] : []), account], {env, stdio:["ignore", "pipe", "ignore"]});
    const chunks = [];
    let bytes = 0;
    const timer = setTimeout(() => child.kill("SIGKILL"), interactive ? 120000 : 5000);
    child.stdout.on("data", chunk => {
      bytes += chunk.length;
      if (bytes > 65536) child.kill("SIGKILL");
      else chunks.push(chunk);
    });
    child.once("error", () => {clearTimeout(timer); resolve(null);});
    child.once("close", code => {clearTimeout(timer); resolve(code === 0 && bytes > 0 && bytes <= 65536 ? Buffer.concat(chunks).toString("utf8") : null);});
  });
}

/**
 * Direct Windows Credential Manager reader using PowerShell C# reflection without extra node-gyp dependencies
 */
function readWindowsCredentialToken(username) {
  return new Promise((resolve) => {
    const targetCandidates = [
      username ? `HikLink-claw-cli/Global-${username}5098` : "",
      username ? `HikLink-cli/Global-${username}5098` : "",
      username ? `HikLink-claw-cli/Global-${username}` : "",
      username ? `HikLink-cli/Global-${username}` : "",
      username ? `HikLink-cli/HiClaw-${username}` : "",
    ].filter(Boolean);

    const script = `
$targets = @('${targetCandidates.map(value => value.replaceAll("'", "''")).join("','")}')
$source = @"
using System;
using System.Runtime.InteropServices;
using System.Text;

public class WinCredReader {
    [DllImport("advapi32.dll", EntryPoint = "CredReadW", CharSet = CharSet.Unicode, SetLastError = true)]
    public static extern bool CredRead(string target, int type, int reservedFlag, out IntPtr credentialPtr);

    [DllImport("advapi32.dll", EntryPoint = "CredFree", SetLastError = true)]
    public static extern void CredFree(IntPtr credentialPtr);

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    public struct CREDENTIAL {
        public int Flags;
        public int Type;
        public string TargetName;
        public string Comment;
        public long LastWritten;
        public int CredentialBlobSize;
        public IntPtr CredentialBlob;
        public int Persist;
        public int AttributeCount;
        public IntPtr Attributes;
        public string TargetAlias;
        public string UserName;
    }

    public static string Read(string target) {
        IntPtr ptr;
        if (CredRead(target, 1, 0, out ptr)) {
            try {
                CREDENTIAL cred = (CREDENTIAL)Marshal.PtrToStructure(ptr, typeof(CREDENTIAL));
                if (cred.CredentialBlobSize > 0) {
                    byte[] bytes = new byte[cred.CredentialBlobSize];
                    Marshal.Copy(cred.CredentialBlob, bytes, 0, cred.CredentialBlobSize);
                    return Encoding.UTF8.GetString(bytes);
                }
            } finally {
                CredFree(ptr);
            }
        }
        return null;
    }
}
"@
Add-Type -TypeDefinition $source

foreach ($target in $targets) {
    $res = [WinCredReader]::Read($target)
    if ($res) {
        Write-Output $res
        exit 0
    }
}
exit 1
`;

    const ps = spawn("powershell", ["-NoProfile", "-Command", script], {
      windowsHide: true,
      stdio: ["ignore", "pipe", "ignore"],
    });

    let out = "";
    ps.stdout.on("data", (d) => {
      out += d.toString("utf8");
    });

    ps.on("close", (code) => {
      if (code === 0 && out.trim()) {
        try {
          const parsed = JSON.parse(out.trim());
          if (parsed && typeof parsed.token === "string" && parsed.token) {
            return resolve(parsed.token);
          }
        } catch {}
      }
      resolve(null);
    });

    ps.on("error", () => resolve(null));
  });
}

/**
 * Read saved password from Windows Credential Manager or system storage
 */
export async function readSystemCredentialPassword(username, {interactive = false} = {}) {
  if (process.platform === "darwin") {
    const account = await macCredentialAccount(username);
    if (!account) return null;
    const text = await readMacCredential(`pwd-${account}`, {interactive});
    if (!text) return null;
    // Support raw passwords and legacy JSON wrappers without exposing either.
    let value;
    try {
      const parsed = JSON.parse(text);
      value = typeof parsed === "string" ? parsed : parsed && typeof parsed === "object" ? parsed.password : text;
    }
    catch { value = text; }
    return typeof value === "string" && value && !/[\r\n\0]/.test(value) ? value : null;
  }
  if (process.platform === "win32") {
    return readWindowsCredentialPassword(username);
  }
  return null;
}

/**
 * Save password to Windows Credential Manager or system storage
 */
export async function saveSystemCredentialPassword(username, password) {
  if (!username || !password) return false;
  if (process.platform === "darwin") {
    if (typeof password !== "string" || /[\r\n\0]/.test(password)) return false;
    const account = await macCredentialAccount(username);
    if (!account) return false;
    const helper = path.resolve(__dirname, "../../../lib/hiklink-keychain");
    if (!fs.existsSync(helper)) return false;
    return new Promise(resolve => {
      const env = {...process.env};
      delete env.HIKLINK_PASSWORD;
      const child = spawn(helper, ["--write-password", `pwd-${account}`], {env, stdio:["pipe", "ignore", "ignore"]});
      const timer = setTimeout(() => child.kill("SIGKILL"), 5000);
      child.stdin.on("error", () => {});
      child.stdin.end(JSON.stringify({username,password}));
      child.once("error", () => {clearTimeout(timer); resolve(false);});
      child.once("close", code => {clearTimeout(timer); resolve(code === 0);});
    });
  }
  if (process.platform === "win32") {
    return writeWindowsCredentialPassword(username, password);
  }
  return false;
}

function readWindowsCredentialPassword(username) {
  return new Promise((resolve) => {
    if (!username) return resolve(null);
    const target = `HikLink-cli/auth-${username}`;
    const script = `
$source = @"
using System;
using System.Runtime.InteropServices;
using System.Text;

public class WinCredReader {
    [DllImport("advapi32.dll", EntryPoint = "CredReadW", CharSet = CharSet.Unicode, SetLastError = true)]
    public static extern bool CredRead(string target, int type, int reservedFlag, out IntPtr credentialPtr);

    [DllImport("advapi32.dll", EntryPoint = "CredFree", SetLastError = true)]
    public static extern void CredFree(IntPtr credentialPtr);

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    public struct CREDENTIAL {
        public int Flags;
        public int Type;
        public string TargetName;
        public string Comment;
        public long LastWritten;
        public int CredentialBlobSize;
        public IntPtr CredentialBlob;
        public int Persist;
        public int AttributeCount;
        public IntPtr Attributes;
        public string TargetAlias;
        public string UserName;
    }

    public static string Read(string target) {
        IntPtr ptr;
        if (CredRead(target, 1, 0, out ptr)) {
            try {
                CREDENTIAL cred = (CREDENTIAL)Marshal.PtrToStructure(ptr, typeof(CREDENTIAL));
                if (cred.CredentialBlobSize > 0) {
                    byte[] bytes = new byte[cred.CredentialBlobSize];
                    Marshal.Copy(cred.CredentialBlob, bytes, 0, cred.CredentialBlobSize);
                    return Encoding.UTF8.GetString(bytes);
                }
            } finally {
                CredFree(ptr);
            }
        }
        return null;
    }
}
"@
Add-Type -TypeDefinition $source
$res = [WinCredReader]::Read('${target.replaceAll("'", "''")}')
if ($res) {
    Write-Output $res
    exit 0
}
exit 1
`;
    const ps = spawn("powershell", ["-NoProfile", "-Command", script], {
      windowsHide: true,
      stdio: ["ignore", "pipe", "ignore"],
    });

    let out = "";
    ps.stdout.on("data", (d) => {
      out += d.toString("utf8");
    });

    ps.on("close", (code) => {
      if (code === 0 && out.trim()) {
        try {
          const parsed = JSON.parse(out.trim());
          if (parsed && typeof parsed.password === "string" && parsed.password) {
            return resolve(parsed.password);
          }
        } catch {}
      }
      resolve(null);
    });

    ps.on("error", () => resolve(null));
  });
}

function writeWindowsCredentialPassword(username, password) {
  return new Promise((resolve) => {
    const target = `HikLink-cli/auth-${username}`;
    const payload = JSON.stringify({ username, password });
    const script = `
$source = @"
using System;
using System.Runtime.InteropServices;
using System.Text;

public class WinCredWriter {
    [DllImport("advapi32.dll", EntryPoint = "CredWriteW", CharSet = CharSet.Unicode, SetLastError = true)]
    public static extern bool CredWrite([In] ref CREDENTIAL userCredential, [In] uint flags);

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    public struct CREDENTIAL {
        public int Flags;
        public int Type;
        public string TargetName;
        public string Comment;
        public long LastWritten;
        public int CredentialBlobSize;
        public IntPtr CredentialBlob;
        public int Persist;
        public int AttributeCount;
        public IntPtr Attributes;
        public string TargetAlias;
        public string UserName;
    }

    public static bool Write(string target, string userName, string blob) {
        byte[] bytes = Encoding.UTF8.GetBytes(blob);
        IntPtr blobPtr = Marshal.AllocHGlobal(bytes.Length);
        Marshal.Copy(bytes, 0, blobPtr, bytes.Length);

        CREDENTIAL cred = new CREDENTIAL();
        cred.Type = 1; // Generic
        cred.TargetName = target;
        cred.CredentialBlobSize = bytes.Length;
        cred.CredentialBlob = blobPtr;
        cred.Persist = 2; // Local machine persistence
        cred.UserName = userName;

        bool result = CredWrite(ref cred, 0);
        Marshal.FreeHGlobal(blobPtr);
        return result;
    }
}
"@
Add-Type -TypeDefinition $source
$blob = [System.Console]::In.ReadToEnd()
$ok = [WinCredWriter]::Write('${target.replaceAll("'", "''")}', '${username.replaceAll("'", "''")}', $blob)
if ($ok) { exit 0 } else { exit 1 }
`;
    const ps = spawn("powershell", ["-NoProfile", "-Command", script], {
      windowsHide: true,
      stdio: ["pipe", "ignore", "ignore"],
    });

    ps.stdin.end(payload);

    ps.on("close", (code) => {
      resolve(code === 0);
    });

    ps.on("error", () => resolve(false));
  });
}

/**
 * Check if a JWT token is expired (with 60-second buffer)
 */
export function isTokenExpired(token) {
  if (!token || typeof token !== "string") return true;
  try {
    const parts = token.split(".");
    // Opaque tokens have no locally readable expiry; the service validates them.
    if (parts.length < 2) return false;
    const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
    if (!payload.exp) return false;
    const now = Math.floor(Date.now() / 1000);
    return payload.exp <= now + 60;
  } catch {
    return false;
  }
}
