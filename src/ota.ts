import { CallstackOTADriver, OTA } from 'nitro-ota'
import { Platform } from 'nitro-ui-core'
import callstack from '../callstack.json'

/**
 * Configures the over-the-air update client once at startup.
 * Catalogs and objects are self-hosted by our backend at https://shoppinglist.343max.de/ota
 * and signed with our own Ed25519 key. Debug builds have no OTA identity and treat every call as a no-op.
 */
OTA.configure({
  driver: new CallstackOTADriver(callstack),
  platform: Platform.OS === 'android' ? 'android' : 'ios',
  onEvent(event) {
    if (event.type === 'error') console.warn(`OTA ${event.phase} error: ${event.message}`)
  },
})
