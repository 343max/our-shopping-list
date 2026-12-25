// Shopping List scanner reader (runs on the host with the USB barcode scanner).
// Reads barcodes from the serial scanner and sends each one to POST /api/scan on the
// shopping list backend. All product lookup and list updates happen there.
import { SerialPort } from 'serialport'
import { ReadlineParser } from '@serialport/parser-readline'

function parseDelimiter(value) {
  // Accept real control characters as well as the literal escapes \r and \n.
  return value.replace(/\\r/g, '\r').replace(/\\n/g, '\n')
}

const config = {
  url: (process.env.SHOPPING_LIST_URL || 'https://shoppinglist.343max.de').replace(/\/+$/, ''),
  scanKey: process.env.SHOPPING_LIST_SCAN_KEY || '',
  listName: process.env.SHOPPING_LIST_NAME || undefined,
  device: process.env.SCANNER_DEV || '/dev/scanner',
  baudRate: Number(process.env.SCANNER_BAUD_RATE || 115200),
  delimiter: parseDelimiter(process.env.SCANNER_DELIMITER ?? '\\r'),
  testEans: process.env.TEST_EANS || '',
}

async function sendBarcode(raw) {
  const barcode = String(raw).trim()
  if (barcode.length === 0) return
  console.log(`Barcode scanned: ${barcode}`)
  if (config.scanKey.length === 0) {
    console.error('SHOPPING_LIST_SCAN_KEY is not set; cannot send the barcode.')
    return
  }
  const body = { barcode }
  if (config.listName !== undefined) body.listName = config.listName
  try {
    const response = await fetch(`${config.url}/api/scan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Scan-Key': config.scanKey },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(20000),
    })
    const text = await response.text()
    if (!response.ok) {
      console.error(`Shopping list API returned HTTP ${response.status}: ${text}`)
      return
    }
    const result = JSON.parse(text)
    const quantity = result.item && result.item.quantity > 1 ? ` (quantity ${result.item.quantity})` : ''
    switch (result.outcome) {
      case 'added':
        console.log(`Added "${result.item.name}"${quantity} to "${result.list.name}" [${result.lookup}]`)
        break
      case 'incremented':
        console.log(`Increased "${result.item.name}"${quantity} in "${result.list.name}"`)
        break
      case 'reopened':
        console.log(`Put "${result.item.name}"${quantity} back on "${result.list.name}"`)
        break
      default:
        console.log(text)
    }
  } catch (error) {
    console.error(`Could not send ${barcode} to the shopping list: ${error instanceof Error ? error.message : String(error)}`)
  }
}

async function main() {
  if (config.testEans.trim().length > 0) {
    for (const ean of config.testEans.split(',')) {
      await sendBarcode(ean)
    }
    return
  }

  const parser = new ReadlineParser({ delimiter: config.delimiter })
  const port = new SerialPort({ path: config.device, baudRate: config.baudRate, autoOpen: true })
  port.on('error', (error) => {
    console.error(`Serial port error: ${error.message}`)
  })
  port.pipe(parser)
  parser.on('data', (data) => {
    void sendBarcode(data)
  })

  console.log(`Reading barcodes from ${config.device} at ${config.baudRate} baud -> ${config.url}`)
  console.log('Ready to scan!')
  process.stdin.resume()
}

void main()
