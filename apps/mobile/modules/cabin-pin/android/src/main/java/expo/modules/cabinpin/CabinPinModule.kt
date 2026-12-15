package expo.modules.cabinpin

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.PBEKeySpec

class CabinPinModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("CabinPin")

    // Expo runs AsyncFunction on a background queue, away from Hermes and the UI.
    AsyncFunction("derive") { pin: String, salt: String ->
      derivePin(pin, salt)
    }
  }
}

internal fun derivePin(pin: String, salt: String): String {
  // Existing PINs used the hex salt as UTF-8 text, not decoded bytes.
  val spec = PBEKeySpec(pin.toCharArray(), salt.toByteArray(Charsets.UTF_8), 120_000, 256)
  return try {
    val key = SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(spec)
    key.encoded.joinToString("") { "%02x".format(it) }
  } finally {
    spec.clearPassword()
  }
}
