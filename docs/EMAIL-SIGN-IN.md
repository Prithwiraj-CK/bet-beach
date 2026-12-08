# Accounts that need an email

By default a player types a username and the browser remembers the account. With email sign-in switched on, every account belongs to an email address:

1. The player picks **Continue with Google**, or types an email and gets a code from Privy.
2. The trading service checks that login with Privy and signs a ticket that lasts two minutes.
3. The game server accepts that ticket, and nothing else. A new player then picks a username.
4. The player's Solana wallet is created with the account. Privy holds its keys.

The account opens on any device or game address. The sign-in screen asks players to sign in the same way each time (see Google below).

## Switching it on

1. Set up Privy as in `docs/TRADING-SETUP.md` (Steps 2 to 4 and 6): app ID, app secret, authorization key and policy ID, in `.tools/trading.private.json`.
   - Sign-in needs the app ID and secret. Creating the wallet at sign-up also needs the authorization key ID and the policy ID.
   - Under **Login methods** turn on **Email**, and **Google** (on the **Socials** tab). Under **Allowed origins** add every address players open the game from.
   - Real trading can stay off (`"tradingEnabled": false`).
2. Add the shared secret to `.env`. This writes a random one without showing it:

   ```bash
   echo "EMAIL_SIGN_IN_SECRET=$(openssl rand -hex 32)" >> .env
   ```

3. Restart the backend. The game server's log says `Accounts need an email sign-in`.

The game server and the trading service must get the same value. `npm run backend` passes `.env` to both. If you start them yourself, give Nakama `--runtime.env EMAIL_SIGN_IN_SECRET=…` and give the trading service the same variable.

To go back to username accounts, remove the line and restart.

## Google

Turning Google on in Privy is enough to try it: Privy supplies its own Google credentials. Before real players use it:

1. In Google Cloud create an OAuth client of type **Web application**, with the redirect URI `https://auth.privy.io/api/v1/oauth/callback`, and enter its client ID and secret under Google on Privy's **Socials** tab. Test this on a development Privy app first; saved credentials reach all players at once.
2. In Privy under **Configuration → App settings → Advanced**, list the allowed OAuth redirect URLs, so Google can only send players back to your game. Each must be the exact address with `https` and no trailing slash, for example `https://your-game-domain.com`, and its domain must be in the allowed origins. Once any URL is listed, plain `http` test addresses stop working with Google.

**Check this with your own address:** sign up with the email code, sign out, then choose Google with the same Gmail address. Privy's documentation does not say whether that opens the same account or makes a second one.

Google refuses to sign people in inside the browser built into some chat and social apps. Those players can use the email code.

## Before switching on a server people already use

- Username (guest) accounts and old email-and-password accounts can no longer sign in. Their characters are not moved to the new email accounts.
- Players already signed in stay in until their session runs out (up to 30 days). Changing the server's session keys signs everyone out at once.
- The trading service must be running, or nobody can sign in.
- `POST /trading/sign-in` is open to the internet. It limits each Privy user, but put a per-address limit on it at your web server too.

## What is not built

- Apple sign-in. It also proves an email and the server would accept it, but the screen has no button for it.
- Joining a Google login and an email-code login into one account.
- Moving an old guest account to an email.
