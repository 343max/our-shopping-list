export type Routes = {
  Lists: undefined
  ListDetail: { listId: string; name: string }
  Scan: { listId?: string; listName?: string } | undefined
  Settings: undefined
}
