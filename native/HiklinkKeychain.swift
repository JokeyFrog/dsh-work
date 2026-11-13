import Foundation
import Security
import LocalAuthentication

// A separate process keeps the no-interaction setting away from the DSH host.
// Never fall back to security(1): it can prompt even with stdin disconnected.
let args = CommandLine.arguments
let interactive = args.count == 3 && args[1] == "--interactive"
let writing = args.count == 3 && args[1] == "--write-password"
guard args.count == (interactive || writing ? 3 : 2), let account = args.last,
      account.hasPrefix("Global-") || account.hasPrefix("pwd-Global-") else { exit(2) }
guard SecKeychainSetUserInteractionAllowed(interactive) == errSecSuccess else { exit(1) }
defer { SecKeychainSetUserInteractionAllowed(true) }
if writing {
    var data = Data()
    while true {
        let chunk = FileHandle.standardInput.readData(ofLength: 4096)
        if chunk.isEmpty { break }
        data.append(chunk)
        if data.count > 65536 { exit(2) }
    }
    guard let value = try? JSONSerialization.jsonObject(with: data) as? [String: String],
          Set(value.keys) == Set(["username", "password"]),
          let username = value["username"], !username.isEmpty,
          let password = value["password"], !password.isEmpty,
          password.rangeOfCharacter(from: .newlines) == nil, !password.contains("\0"),
          account.hasPrefix("pwd-Global-" + username) else { exit(2) }
    // Read and write in one executable: macOS also checks the writer's code
    // partition when a credential changes. Different writers revoke silent reads.
    let service = "HikLink-cli"
    var item: SecKeychainItem?
    let found = service.withCString { servicePtr in
        account.withCString { accountPtr in
            SecKeychainFindGenericPassword(nil, UInt32(service.utf8.count), servicePtr,
                UInt32(account.utf8.count), accountPtr, nil, nil, &item)
        }
    }
    guard found == errSecSuccess, let item else { exit(1) }
    let status = data.withUnsafeBytes { bytes in
        SecKeychainItemModifyAttributesAndData(item, nil, UInt32(data.count), bytes.baseAddress)
    }
    exit(status == errSecSuccess ? 0 : 1)
}
let context = LAContext()
context.interactionNotAllowed = !interactive
let query: [String: Any] = [
    kSecClass as String: kSecClassGenericPassword,
    kSecAttrService as String: "HikLink-cli",
    kSecAttrAccount as String: account,
    kSecReturnData as String: true,
    kSecMatchLimit as String: kSecMatchLimitOne,
    kSecUseAuthenticationContext as String: context,
]
var value: CFTypeRef?
let status = SecItemCopyMatching(query as CFDictionary, &value)
guard status == errSecSuccess,
      let data = value as? Data, !data.isEmpty, data.count <= 65536 else { exit(1) }
FileHandle.standardOutput.write(data)
