import { createContext, useCallback, useContext, useMemo, useState, type PropsWithChildren } from 'react'
import { clearConnection, loadConnection, saveConnection, type Connection } from './storage'

interface ConnectionStore {
  connection: Connection | undefined
  connect(connection: Connection): void
  forget(): void
}

const ConnectionContext = createContext<ConnectionStore | null>(null)

export function ConnectionProvider({ children }: PropsWithChildren) {
  const [connection, setConnection] = useState<Connection | undefined>(loadConnection)

  const connect = useCallback((next: Connection) => {
    saveConnection(next)
    setConnection(next)
  }, [])

  const forget = useCallback(() => {
    clearConnection()
    setConnection(undefined)
  }, [])

  const store = useMemo<ConnectionStore>(() => ({ connection, connect, forget }), [connection, connect, forget])
  return <ConnectionContext.Provider value={store}>{children}</ConnectionContext.Provider>
}

export function useConnection(): ConnectionStore {
  const store = useContext(ConnectionContext)
  if (store === null) throw new Error('Connection screens require ConnectionProvider.')
  return store
}

export function useConnectionOrThrow(): Connection {
  const { connection, forget } = useConnection()
  if (connection === undefined) throw new Error('This screen requires a connection.')
  return connection
}
