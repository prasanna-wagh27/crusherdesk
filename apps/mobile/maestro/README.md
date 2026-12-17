# Android cabin smoke tests

Use Maestro 2.13 or later with a portrait Android device or emulator, an installed
CrusherDesk APK (`in.crusherdesk.cabin`), and a reachable test API configured in
the build. Use a viewport at least 360 dp wide with at least 640 dp of usable
height so the bottom navigation remains visible. Run on a dedicated QA account
and device because the flows create trips and a support case, sign a trip, and
toggle airplane mode.

Prepare a Marathi operator with a two-day history window and one brass-only test
plant. Seed an active customer, material and vehicle, then save a recent trip
linking all three so the recent vehicle chip appears. The
operator device needs at least three unused offline challan numbers. Seed a
separate unsigned trip at the same plant dated more than two days ago. Its
challan is used once by the signing flow. Use the exact party and material names
printed in the cabin UI.

Export the fixture values in the shell. Maestro reads the variables prefixed with `MAESTRO_` from the
shell environment, including the QA credentials. For a fresh sign-in check, start from a clean QA app install. The
login flow also accepts an existing operator session so it preserves the
app's remembered printer between runs.

| Environment variable | Fixture value |
| --- | --- |
| `MAESTRO_CABIN_PHONE` | QA operator login |
| `MAESTRO_CABIN_PASSWORD` | QA operator password |
| `MAESTRO_CABIN_VEHICLE_REG` | The normalized registration, for example `MH12AB1234` |
| `MAESTRO_CABIN_CUSTOMER` | Customer name the flows pick |
| `MAESTRO_CABIN_MATERIAL` | Material name the flows pick |
| `MAESTRO_CABIN_UNSIGNED_CHALLAN` | The older unsigned challan |

From the repository root, run the flows in this order:

```sh
maestro test apps/mobile/maestro/login.yaml
maestro test apps/mobile/maestro/trip-print.yaml
maestro test apps/mobile/maestro/offline-trips-sync.yaml
maestro test apps/mobile/maestro/mark-signed.yaml
maestro test apps/mobile/maestro/report-problem.yaml
```

Pair a physical 80 mm Bluetooth Classic printer and enable automatic printing in Settings before running
`trip-print.yaml`. That flow measures from vehicle selection to the **printed**
receipt and fails at 30 seconds. The customer and material steps require
explicit choices for each trip. For the offline flows, check that Wi-Fi turns off with
airplane mode. The flows restore connectivity when they finish.

The release timing check still needs three trained operators on the target
phone. Record enough runs to compute the 90th percentile. Confirm the actual
paper output, signed APK install, camera permissions, and OCR evaluation on
hardware.

For a read-only layout check, start on an unlocked Marathi Home screen with diesel access and
no draft. Run `maestro test apps/mobile/maestro/cabin-layout.yaml`. The flow checks content
inside the scrolling area as well as the navigation and Save controls.
