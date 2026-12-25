import { Text as RendererText, type TextProps } from 'nitro-ui-renderer'
import { useTheme } from './theme'

/** Text that follows the app's ink color, unless `color` is set. */
export function Text({ color, ...props }: TextProps) {
  const theme = useTheme()
  return <RendererText {...props} color={color ?? theme.ink} />
}
