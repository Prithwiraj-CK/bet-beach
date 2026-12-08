# Privy policy for the trading desks

This policy limits what the game server's authorization key may do with players' wallets. Create it once in the Privy dashboard of the **game's** Privy app (see `docs/TRADING-SETUP.md`).

In Privy Dashboard → **Policies** → **Create policy** (chain: Solana). Add the eleven rules below. Every rule has the same settings except **Name** and **Value**:

| Field | Value |
|---|---|
| Method | `signTransaction` |
| Condition 1, field source | `Solana Program instruction` |
| Condition 1, field | `Program ID` |
| Condition 1, operator | `Equals` |
| Condition 1, value | from the table below |
| Action | `Allow` |

| # | Name | Value (program ID) | Used by |
|---|---|---|---|
| 1 | allow jupiter prediction | `3ZZuTbwC6aJbvteyVxXUS7gtFYdf7AuXeitx6VyvjvUp` | Prediction Hall bets, sells, claims |
| 2 | allow jupiter perps | `PERPHjGBqRHArX4DySjwM6UJHiR3sWAatqfdBS2qQJu` | Perps Arena open and close |
| 3 | allow jupiter oracle | `DoVEsk76QybCEHQGzkvYPWLQu9gzNoZZZt3TPiL597e` | Perps price updates |
| 4 | allow jupiter swap | `JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4` | “Get USDC” and BTC 15-minute rounds |
| 5 | allow ed25519 check | `Ed25519SigVerify111111111111111111111111111` | Perps price updates |
| 6 | allow system program | `11111111111111111111111111111111` | Account rent, SOL wrapping |
| 7 | allow token program | `TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA` | USDC, desk fees, withdrawals |
| 8 | allow token 2022 program | `TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb` | Forecast outcome tokens |
| 9 | allow associated token program | `ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL` | Creating the player's token accounts |
| 10 | allow compute budget program | `ComputeBudget111111111111111111111111111111` | Priority fees |
| 11 | allow pm-AMM markets | `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y` | Shared-wallet pm-AMM stakes, trades and settlement |

Save, then copy the **Policy ID** into `.tools/trading.private.json` as `privyPolicyId`.

The prediction program ID was read from Jupiter's prediction vault on chain (`BrTCoKzZoh7waCM3h2MuJKan8fX2A574gedorgPRC3HJ`); the perps, oracle and signature-check IDs from a perps transaction Jupiter built. If Jupiter adds a program, the desk refuses before asking Privy and the audit log names the program. Check it on an explorer, then add it here **and** to `extraPrograms` in the private file.

## What is deliberately left out

- **No `signAndSendTransaction`**: the server signs, then sends through Jupiter's execute endpoints or its own RPC.
- **No `exportPrivateKey`** and no `signMessage` for the server's key. Players own their wallets through their Privy login; the server's key cannot export or sign arbitrary messages.
- **No other DEX or lending programs.**

## Why the server checks more than this policy

Privy policies can only see program IDs, and Jupiter builds the bet and perps transactions itself, so the server checks every one before asking Privy to sign (`trading/src/guard.ts`):

- The player's wallet pays the network fee. Every other signer is either already signed by Jupiter or, for perps, Jupiter's keeper, who signs after us without being able to change the transaction.
- Every program is on the list above (plus Memo); anything else is refused.
- The exact transaction is **simulated** first, and refused if it would take more of the player's USDC than they confirmed, or more SOL than the network fee and refundable account rent (0.025 SOL at most; for “Get USDC”, the SOL being swapped).
- The check runs again at the moment of signing, and the signed copy must be byte-for-byte the message that was checked.

The desk's own transactions (the USDC desk fee and withdrawals) are built by the server and checked instruction by instruction (`trading/src/allowlist.ts`): token transfers only to the treasury's and referrer's USDC accounts or the confirmed withdrawal address, and SOL only to the withdrawal address.

## Same rules as JSON (for the Privy API)

```json
[
  { "name": "allow jupiter prediction", "method": "signTransaction", "action": "ALLOW", "conditions": [{ "field_source": "solana_program_instruction", "field": "programId", "operator": "eq", "value": "3ZZuTbwC6aJbvteyVxXUS7gtFYdf7AuXeitx6VyvjvUp" }] },
  { "name": "allow jupiter perps", "method": "signTransaction", "action": "ALLOW", "conditions": [{ "field_source": "solana_program_instruction", "field": "programId", "operator": "eq", "value": "PERPHjGBqRHArX4DySjwM6UJHiR3sWAatqfdBS2qQJu" }] },
  { "name": "allow jupiter oracle", "method": "signTransaction", "action": "ALLOW", "conditions": [{ "field_source": "solana_program_instruction", "field": "programId", "operator": "eq", "value": "DoVEsk76QybCEHQGzkvYPWLQu9gzNoZZZt3TPiL597e" }] },
  { "name": "allow jupiter swap", "method": "signTransaction", "action": "ALLOW", "conditions": [{ "field_source": "solana_program_instruction", "field": "programId", "operator": "eq", "value": "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4" }] },
  { "name": "allow ed25519 check", "method": "signTransaction", "action": "ALLOW", "conditions": [{ "field_source": "solana_program_instruction", "field": "programId", "operator": "eq", "value": "Ed25519SigVerify111111111111111111111111111" }] },
  { "name": "allow system program", "method": "signTransaction", "action": "ALLOW", "conditions": [{ "field_source": "solana_program_instruction", "field": "programId", "operator": "eq", "value": "11111111111111111111111111111111" }] },
  { "name": "allow token program", "method": "signTransaction", "action": "ALLOW", "conditions": [{ "field_source": "solana_program_instruction", "field": "programId", "operator": "eq", "value": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA" }] },
  { "name": "allow token 2022 program", "method": "signTransaction", "action": "ALLOW", "conditions": [{ "field_source": "solana_program_instruction", "field": "programId", "operator": "eq", "value": "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb" }] },
  { "name": "allow associated token program", "method": "signTransaction", "action": "ALLOW", "conditions": [{ "field_source": "solana_program_instruction", "field": "programId", "operator": "eq", "value": "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL" }] },
  { "name": "allow pm-AMM markets", "method": "signTransaction", "action": "ALLOW", "conditions": [{ "field_source": "solana_program_instruction", "field": "programId", "operator": "eq", "value": "GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y" }] },
  { "name": "allow compute budget program", "method": "signTransaction", "action": "ALLOW", "conditions": [{ "field_source": "solana_program_instruction", "field": "programId", "operator": "eq", "value": "ComputeBudget111111111111111111111111111111" }] }
]
```

The field and operator names follow the Valhalla bot's dashboard guide; check them against Privy's current API reference before using the API, since that part was not tested against Privy.
