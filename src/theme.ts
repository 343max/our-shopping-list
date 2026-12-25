import { useColorScheme } from 'nitro-ui-renderer'

export interface Theme {
  background: string
  card: string
  field: string
  ink: string
  muted: string
  line: string
  accent: string
  accentDisabled: string
  accentSoft: string
  onAccentSoft: string
  onAccent: string
  danger: string
  dangerSoft: string
  scanBg: string
  scanText: string
  checkedText: string
}

const light: Theme = {
  background: '#F3F6F2',
  card: '#FFFFFF',
  field: '#E9EFEA',
  ink: '#13201A',
  muted: '#5C6E65',
  line: '#D7E2DB',
  accent: '#1F6E62',
  accentDisabled: '#A9BFB8',
  accentSoft: '#DCEFEA',
  onAccentSoft: '#17544B',
  onAccent: '#FFFFFF',
  danger: '#B4402F',
  dangerSoft: '#F6E3DE',
  scanBg: '#F6E8C8',
  scanText: '#76530F',
  checkedText: '#8C9C94',
}

const dark: Theme = {
  background: '#0E1412',
  card: '#18211D',
  field: '#212B27',
  ink: '#ECF3EF',
  muted: '#9DAEA6',
  line: '#2A3631',
  accent: '#49A896',
  accentDisabled: '#3C534C',
  accentSoft: '#15332D',
  onAccentSoft: '#8FD4C6',
  onAccent: '#04211B',
  danger: '#E0705F',
  dangerSoft: '#33201C',
  scanBg: '#3A2F16',
  scanText: '#F2CD7E',
  checkedText: '#5F7169',
}

export function useTheme(): Theme {
  return useColorScheme() === 'dark' ? dark : light
}
