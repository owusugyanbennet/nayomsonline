# NAYOMS IMPORTATION Full-Stack App

## Run locally

```bash
npm start
```

Open http://localhost:3000

In local development, OTP codes are shown in the page’s confirmation toast. This development-only behavior is disabled when `NODE_ENV=production`.

## Phone verification and password recovery

Production OTP delivery supports Arkesel or Twilio. For Ghana, Arkesel can send to Ghana mobile numbers without requiring a Twilio phone number. Create an Arkesel account, generate an API key, and register/enable a sender ID in its dashboard. Then add these variables to your hosting provider (for example, Render’s Environment settings):

- `SMS_PROVIDER` = `arkesel`
- `ARKESEL_API_KEY` = your private Arkesel API key
- `ARKESEL_SENDER_ID` = your approved Arkesel sender ID
- `NAYOMS_ADMIN_PASSWORD` (a private admin password at least 12 characters long)

Alternatively, choose `SMS_PROVIDER=twilio` and configure `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, and `TWILIO_FROM_NUMBER` if Twilio supports your use case and destination. See the [Arkesel API documentation](https://developers.arkesel.com/) and [Arkesel account portal](https://account.arkesel.com/).

The app sends a six-digit code to the customer’s Ghana phone number. Codes expire after 10 minutes, can only be requested once per minute, and allow at most five verification attempts. Customer passwords are stored as salted PBKDF2 hashes; account sessions use an HttpOnly cookie.

The admin dashboard and product/order management APIs require a server-side admin session. The admin password is never embedded in the storefront; configure `NAYOMS_ADMIN_PASSWORD` before using the dashboard.

Customer accounts are stored in `data/users.json` alongside the existing JSON-backed products and orders. Back up this file and use persistent storage for deployments that may replace local files.

## Deploy

This project is ready for Node.js hosting platforms such as Render, Railway, or a VPS.

### Required build/runtime settings
- Node.js version: 18+
- Start command: `node server.js`

### Notes
- The app uses local JSON files for storage, so it is suitable for demo deployment.
- For production, replace the file-based storage with MongoDB or PostgreSQL.
- Configure either Arkesel or Twilio SMS settings, plus the admin password, before deploying; production intentionally does not expose or bypass OTP codes when SMS is unavailable.
