# Private scorer: Oasis ROFL app

Personal-tier charges are scored and sealed inside this container, running in an Intel TDX TEE as an
Oasis ROFL app. Its image is measured and registered on Sapphire, so anyone can check which code
handles personal charges. The sealing key per employee (`sealing-v1:<employeeId>`) comes from
`rofl-appd` and only exists inside attested instances of this app.

The main app calls it through `lib/sponsors/oasis.ts` when `OASIS_ROFL_URL` is set; otherwise the same
flow runs on a local AES-256-GCM mock (badged "mock" in the UI).

## Deploy (testnet)

Needs the [Oasis CLI](https://github.com/oasisprotocol/cli), Docker, and a funded testnet account
(faucet: https://faucet.testnet.oasis.io). Creating the app takes a 100 TEST deposit; renting a TDX
node on the ROFL marketplace is billed per hour.

```bash
# 1. image (from the repo root), push it public, then pin the digest in rofl/compose.yaml
docker build --platform linux/amd64 -f rofl/Dockerfile -t docker.io/<you>/reimburse-rofl .
docker push docker.io/<you>/reimburse-rofl

cd rofl
oasis rofl init                      # writes current artifacts into rofl.yaml (keep our fields)
oasis rofl create --network testnet  # registers the app on Sapphire -> app id rofl1...
oasis rofl build                     # builds the ORC bundle, records enclave identities
echo -n "<random-hex>" | oasis rofl secret set EMPLOYEE_TOKEN_SECRET -
oasis rofl update                    # pushes policy + secrets on-chain
oasis rofl deploy                    # rents a TDX machine from the marketplace and starts it
oasis rofl machine show              # shows the proxy URL, e.g. https://p8080.mXXX.test-proxy-b.rofl.app
```

Then in the app's env: `OASIS_ROFL_URL=<proxy url>`, `OASIS_ROFL_APP_ID=rofl1...`.

## Verify

- `oasis rofl show` / the Oasis explorer list the app id and the enclave identities it accepts
- `GET <proxy>/health` returns that app id, read from inside the enclave
- the proxy terminates TLS inside the enclave; its key is published in the machine's `net.oasis.tls.pk` metadata

## Endpoints

| route | body | returns |
| --- | --- | --- |
| `POST /score` | `{ tx, ctx }` | work/unsure in the clear, personal as `{ tier, sealed }` |
| `POST /open` | `{ employeeId, sealed }` + `x-employee-token` | the employee's own details |
| `GET /health` | | `{ ok, appId }` |

`x-employee-token` is `HMAC-SHA256(EMPLOYEE_TOKEN_SECRET, employeeId)` in the demo. In production
`/open` should verify the employee's own login (OIDC or passkey) instead, so the company server
can't request a decryption on someone's behalf.

## Known limits

- Personal history sealed under ROFL can't be read by the app, so the app-side score uses redacted
  history; the enclave rescoring only sees what the app sends. Next step: the enclave keeps its own
  encrypted per-employee history on its persistent disk.
- Amount and date stay visible to the company. They're on the corporate card statement anyway.
