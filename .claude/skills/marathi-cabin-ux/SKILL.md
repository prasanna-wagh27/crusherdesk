---
name: marathi-cabin-ux
description: Enforce CrusherDesk cabin supervisor UX and Marathi-first design standards for mobile and web UI.
---
- Target user: Maharashtra crusher supervisor in dust/sunlight on a budget Android phone with drivers waiting.
- Default Trip screen: **4 taps + Print** (Vehicle chip → Customer → Material → Weight/Brass → Print). Pre-fill customer/site from vehicle's last trip and tare from `vehicles.tare_kg`.
- Hide optional fields behind collapsed Marathi chips: `+ भाडे`, `+ सवलत`, `+ अजून माल`, `+ रोख जमा`, `+ पास`.
- Touch targets ≥ 56 px; high-contrast sunlight-readable palette; Indian number format (`₹1,00,000`); Marathi default on operator devices.
- Printer status pill on every screen: `प्रिंटर जोडलेला` (green) / `प्रिंटर बंद` (red, tap to reconnect). Never block saving if printer is off.
- Sync status pill: `सर्व सेव्ह झाले` (green) / `इंटरनेटची वाट पाहत आहे (N)` (amber). Never show words like `outbox`, `locked`, `conflict`, or `rejected` to operators.
- Manual weight is instant; OCR never blocks Print. No logout button on operator cabin phones.
