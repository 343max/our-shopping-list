import { ConnectionScreen } from './ConnectionScreen'
import { useConnection } from './connection'

export function SettingsScreen() {
  const { connection, connect, forget } = useConnection()
  return <ConnectionScreen mode="settings" initial={connection} onConnected={connect} onForget={forget} />
}
