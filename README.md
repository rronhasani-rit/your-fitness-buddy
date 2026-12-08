# Your Fitness Buddy

Your Fitness Buddy is a fitness planning app with an OpenAI coach, calorie and macro estimates, workout programming, nutrition tools, and a private progress dashboard. The app uses browser-native JavaScript, a Node HTTP server, and SQLite. It has no package installation or build step.

## Open the private preview

Visit (http://127.0.0.1:4174/) on the computer running the app. If the preview has stopped, run the following from this folder with Node.js 24 or newer.

```powershell
npm.cmd start
```

The preview binds to loopback. You can use the browser's responsive device mode to test mobile layouts without making the app reachable from another device.

## Enable AI coaching

Copy `.env.example` to `.env`. Set `OPENAI_API_KEY` to an API key from an OpenAI project with billing and model access. Restart the app and sign in before sending a message. `OPENAI_MODEL` defaults to `gpt-4.1-mini` and can be changed to a model your project can use with the Responses API. Keep the key in the server environment or a secret manager.

Chat sends the current message and recent conversation turns to OpenAI. Sharing the saved fitness profile requires a separate opt-in. Saving the conversation stores it in the user's account. Otherwise it lasts for the current page session. The API requests `store: false`; provider retention depends on the project's OpenAI data controls.

## Test the major features

| Feature | Check |
| --- | --- |
| Home and navigation | Follow the two hero actions. Open each destination from the navigation and check that the links wrap on mobile and that the keyboard skip link focuses the main content. |
| Calculator | Use age 30, male equation, 180 cm, 80 kg, moderate activity, and maintenance. Expect approximately 1,780 BMR, 2,759 maintenance calories, 144 g protein, 373 g carbohydrates, 77 g fat, and 39 g fiber at the default macro settings. Change the goal and protein preference and recalculate. |
| Workouts | Compare beginner and advanced strength plans. Switch equipment and confirm that exercise selections update. Choose Push / Pull / Legs with two available days and follow the multiweek rotation. |
| Nutrition | Calculate a target first, then confirm it appears in the nutrition dashboard. Select the plant-based food filter and add a daily intake entry from the dashboard. |
| Account and profile | Create an account with a 12-character or longer password, save a consenting profile, sign out, and sign back in. A second test account should have its own empty profile and logs. |
| Progress | Enter weight, calorie, protein and workout totals for two dates. Change the weigh-in display range. Reopen the app to confirm persistence, edit one date, and delete a row. |
| AI coach | Configure a key, sign in, and send a question. Try a follow-up to check context. Save that thread and reload. Start an unsaved thread and verify it disappears after reload. With the key unset, confirm the UI shows the setup state. |
| Privacy | Delete the profile, logs and conversations separately. Delete a disposable account and verify its old credentials no longer work. |

The independent test suite can be run with Node. The full suite uses an installed Chromium browser and a temporary database. The API-only mode skips browser checks.

```powershell
node tests/check.mjs --api-only
node tests/check.mjs
```

## Production deployment

1. Deploy the Node app to a VM or container with Node.js 24 or newer. Run one instance for this SQLite implementation. Keep the database and its WAL files on a private persistent volume and configure encrypted backups and a restore test.
2. Store `OPENAI_API_KEY` securely. Set `NODE_ENV=production`, `APP_ORIGIN` to the exact public HTTPS origin, and `DATABASE_PATH` to the private volume. Configure the application port and bind address for the hosting environment. Run `node server.mjs`.
3. Terminate TLS at your reverse proxy, preserve the original Host header, and keep the Node port reachable only from the proxy. Use `GET /api/account` with the configured Host as a readiness check. Route both page assets and API requests to the same origin.
4. Verify account isolation, live AI responses, recovery from database backups, and privacy disclosures in staging before opening access. Add a verified email and password recovery workflow before a broad public rollout. For multiple app instances, move account persistence and rate limiting to shared infrastructure.

The browser preview does not require a database account or credentials beyond the optional OpenAI key. Any email used for account creation is used as a login identifier. This build does not send email, verify addresses or support password recovery.
