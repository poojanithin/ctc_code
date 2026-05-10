# Candidate App Maestro Smoke

This flow assumes the candidate app is installed as a dev build with app id:

```bash
com.cuthecrap.candidate
```

It uses an existing candidate account with a complete profile. That keeps the smoke focused on the runtime areas most likely to regress after backend integration: login, tabs, role feed, left swipe dismissal, applications, matches, and settings.

Run the broad smoke:

```bash
maestro test \
  -e CANDIDATE_EMAIL="candidate-test@example.com" \
  -e CANDIDATE_PASSWORD="your-password" \
  candidate-app/.maestro/candidate-smoke.yaml
```

Run the edit-profile smoke:

```bash
maestro test \
  -e CANDIDATE_EMAIL="candidate-test@example.com" \
  -e CANDIDATE_PASSWORD="your-password" \
  -e EDIT_PROFILE_SECONDARY_SKILL="React Native" \
  -e EDIT_PROFILE_IMPACT_DESCRIPTION="Built a real-time booking workflow that reduced manual review time by 40%." \
  -e EDIT_PROFILE_IMPACT_SCALE="10k monthly users" \
  candidate-app/.maestro/candidate-edit-profile.yaml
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
- For the edit-profile smoke, use an account where `EDIT_PROFILE_SECONDARY_SKILL` is not already selected and there are no existing impact examples.
- For Expo Go, the app id is different (`host.exp.Exponent`), so prefer a dev build for this smoke.
