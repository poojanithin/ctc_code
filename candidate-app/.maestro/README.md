# Candidate App Maestro Smoke

This flow assumes the candidate app is installed as a dev build with app id:

```bash
com.cuthecrap.candidate
```

It uses an existing candidate account with a complete profile. That keeps the smoke focused on the runtime areas most likely to regress after backend integration: login, tabs, role feed, left swipe dismissal, applications, matches, and settings.

Run:

```bash
CANDIDATE_EMAIL="candidate-test@example.com" \
CANDIDATE_PASSWORD="your-password" \
maestro test candidate-app/.maestro/candidate-smoke.yaml
```

Simulator setup:

```bash
sudo xcode-select -s /Applications/Xcode.app/Contents/Developer
xcrun simctl list devices available
npx expo run:ios --device "iPhone 17"
```

Then run the Maestro command above.

Notes:

- Use a disposable candidate account that already has `profile_complete = true`.
- The flow performs a left swipe dismissal, so use seed data where dismissing one role is acceptable.
- For Expo Go, the app id is different (`host.exp.Exponent`), so prefer a dev build for this smoke.
