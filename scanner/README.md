# Scanner reader

Thin bridge for the USB barcode scanner (serial device, e.g. `/dev/serial/by-id/usb-USB_Adapter_USB_Device-if00`).
It reads barcode characters from the scanner, and for every complete code it sends one request:

```
POST https://shoppinglist.343max.de/api/scan
X-Scan-Key: <SHOPPING_LIST_SCAN_KEY>
Content-Type: application/json

{ "barcode": "3017620422003" }
```

Everything else — product lookup (Open Food Facts + cache), choosing/creating the list, deduplicating,
increasing quantities — happens in the API (`server/server.ts`) on `shoppinglist.343max.de`.

## Configuration (`.env`, see `.env.example`)

| Variable | Default | Meaning |
| --- | --- | --- |
| `SHOPPING_LIST_URL` | `https://shoppinglist.343max.de` | Backend base URL |
| `SHOPPING_LIST_SCAN_KEY` | — | Required. Matches `SCAN_KEY` in the backend |
| `SHOPPING_LIST_NAME` | backend default (`Shopping`) | Optional list override |
| `SCANNER_DEV` | `/dev/scanner` | Serial device inside the container |
| `SCANNER_BAUD_RATE` | `115200` | Serial baud rate |
| `SCANNER_DELIMITER` | `\r` | Line delimiter the scanner sends (`\r`, `\n`, `\r\n`) |
| `TEST_EANS` | — | Comma-separated barcodes to POST once and exit |

## Run

```sh
docker compose up -d --build
docker compose logs -f          # shows "Ready to scan!" and one line per scan
docker compose run --rm -e TEST_EANS=3017620422003 scanner   # one-off test without scanning
```

Only one container can hold the serial device at a time.
