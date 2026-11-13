import { createHash } from "node:crypto";

export interface CredentialEntry {
  getPassword(): Promise<string | null>;
  setPassword(value: string): Promise<void>;
  deletePassword(): Promise<boolean>;
  deleteCredential(): Promise<boolean>;
}
export type CredentialEntryFactory = (service: string, account: string) => CredentialEntry;
type RecordValue = { kind: "grant"; payload: unknown } | { kind: "api-key"; key?: string };
export interface DshCredentialProvider {
  readRecord(key: string): Promise<RecordValue | undefined>;
  modifyRecord(key: string, mutate: (current: RecordValue | undefined) => Promise<RecordValue | undefined>): Promise<RecordValue | undefined>;
  deleteRecord(key: string): Promise<void>;
}

export const unavailableCredentialEntry: CredentialEntryFactory = () => {
  throw Error("请在 DSH 中使用原生凭据服务");
};

export function dshCredentialKey(service: string, account: string) {
  // DSH key segments accept letters and hyphens, including neither digits nor dots.
  const digest = createHash("sha256").update(JSON.stringify([service, account])).digest("hex");
  return "amr-test-work/credential-" + digest.replace(/[0-9a-f]/g, c => "abcdefghijklmnop"[parseInt(c, 16)]!);
}

export function dshCredentialEntries(provider: DshCredentialProvider): CredentialEntryFactory {
  if (!provider || !["readRecord", "modifyRecord", "deleteRecord"].every(k => typeof provider[k as keyof DshCredentialProvider] === "function"))
    throw Error("DSH 原生凭据服务不可用，请检查插件依赖");
  return (service, account) => {
    const key = dshCredentialKey(service, account);
    const password = (record: RecordValue | undefined) => {
      if (!record) return null;
      const payload = record.kind === "grant" ? record.payload : undefined;
      if (!payload || typeof payload !== "object" || !("version" in payload) || payload.version !== 1 ||
          !("service" in payload) || payload.service !== service || !("account" in payload) || payload.account !== account ||
          !("value" in payload) || typeof payload.value !== "string" || !payload.value)
        throw Error("DSH 凭据记录无效，请重新保存");
      return payload.value;
    };
    const remove = async () => {
      const existing = await provider.readRecord(key);
      password(existing);
      await provider.deleteRecord(key);
      return Boolean(existing);
    };
    return {
      getPassword: async () => password(await provider.readRecord(key)),
      setPassword: async value => {
        if (typeof value !== "string" || !value || Buffer.byteLength(value) > 1024 * 1024)
          throw Error("无法保存空白或过大的凭据");
        await provider.modifyRecord(key, async current => {
          password(current);
          return { kind: "grant", payload: { version: 1, service, account, value } };
        });
      },
      deletePassword: remove,
      deleteCredential: remove,
    };
  };
}
