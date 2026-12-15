package expo.modules.cabinpin

import org.junit.Assert.assertEquals
import org.junit.Test

class CabinPinTest {
  @Test
  fun matchesSavedNobleDigestWithLeadingZero() {
    // Fixture generated with the original @noble/hashes PBKDF2 implementation.
    assertEquals(
      "3eccb5463dd4a60a8c67733e8553d1c84014e7eb07d26a68160f97993b418081",
      derivePin("0123", "0123456789abcdef0123456789abcdef")
    )
  }
}
