import Foundation
import Security
import LocalAuthentication

// A separate process keeps the no-interaction setting away from the DSH host.
// Never fall back to security(1): it can prompt even with stdin disconnected.
let args = CommandLine.arguments
let interactive = args.count == 3 && args[1] == "--interactive"
guard args.count == (interactive ? 3 : 2), let account = args.last,
      account.hasPrefix("Global-") || account.hasPrefix("pwd-Global-") else { exit(2) }
guard SecKeychainSetUserInteractionAllowed(interactive) == errSecSuccess else { exit(1) }
defer { SecKeychainSetUserInteractionAllowed(true) }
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
