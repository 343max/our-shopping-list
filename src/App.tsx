import { useState } from 'react'
import { createStackNavigator, NavigationContainer } from 'nitro-ui-navigation'
import { fetchLists } from './api'
import { ConnectionProvider, useConnection } from './connection'
import { ConnectionScreen } from './ConnectionScreen'
import { ListDetailScreen } from './ListDetailScreen'
import { ListsScreen } from './ListsScreen'
import type { Routes } from './routes'
import { ScanScreen } from './ScanScreen'
import { useSetupLinks } from './setupLink'
import { SettingsScreen } from './SettingsScreen'
import type { Connection } from './storage'

const Stack = createStackNavigator<Routes>()

function ConnectedApp() {
  const { connection, connect } = useConnection()
  const [incoming, setIncoming] = useState<Connection | undefined>(undefined)

  // Setup links: <bundle-id>://setup/?endpoint=<server>&secret=<household code>
  useSetupLinks((link) => {
    if (connection === undefined) {
      // The Join screen fills in the link's endpoint and code and connects with them.
      setIncoming(link)
      return
    }
    // Already connected: verify the link's endpoint and code before switching over.
    void (async () => {
      try {
        await fetchLists(link)
        connect(link)
      } catch (caught) {
        console.warn('Setup link ignored:', caught instanceof Error ? caught.message : caught)
      }
    })()
  })

  if (connection === undefined) {
    return (
      <ConnectionScreen
        mode="join"
        incoming={incoming}
        onConnected={(next) => {
          setIncoming(undefined)
          connect(next)
        }}
      />
    )
  }

  return (
    <NavigationContainer key={`${connection.serverUrl}|${connection.code}`}>
      <Stack.Navigator initialRouteName="Lists">
        <Stack.Screen name="Lists" component={ListsScreen} options={{ headerShown: false }} />
        <Stack.Screen
          name="ListDetail"
          component={ListDetailScreen}
          options={({ route }) => ({ title: route.params.name })}
        />
        <Stack.Screen name="Scan" component={ScanScreen} options={{ headerShown: false }} />
        <Stack.Screen name="Settings" component={SettingsScreen} options={{ title: 'Settings' }} />
      </Stack.Navigator>
    </NavigationContainer>
  )
}

export function App() {
  return (
    <ConnectionProvider>
      <ConnectedApp />
    </ConnectionProvider>
  )
}
