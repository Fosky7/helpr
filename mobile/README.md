# Helpr — phone app

Native iPhone and Android screens built with React Native (Expo). This folder is separate from the website's code and never runs inside a web view.

- `app/` — the screens. Each file is a screen; `(tabs)` holds the bottom tabs.
- `components/ui/` — native building blocks shared by the screens.
- `lib/backend.ts` — the one connection to the backend. It is the same backend the website uses; the address and public key are supplied at build time. Never create a second connection or point at another backend.
- `lib/session.tsx` — sign-in, sign-up and sign-out against that backend, with the session kept in the phone's secure storage.
- `lib/device/` — phone features: camera and photos, sound recording, location (on screen, and in the background when a feature needs it), notifications, in-app purchases through the App Store and Google Play, fingerprint or face unlock, vibration feedback, sharing, secure storage, and letting tablets turn sideways while phones stay upright (`rotation.ts`, switched on in `app/_layout.tsx`). A build asks for a permission only when a screen uses that feature.
