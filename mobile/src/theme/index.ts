import { useColorScheme } from "react-native";

import { colors, darkTheme, lightTheme, radius, sizes } from "./tokens.g";

export { colors, radius, sizes };

export type Theme = { [K in keyof typeof lightTheme]: string } & { dark: boolean };

/** Brand maroon + crimson + gold, following the phone's light or dark setting. */
export function useTheme(): Theme {
  const dark = useColorScheme() === "dark";
  return { ...(dark ? darkTheme : lightTheme), dark };
}

export const spacing = { xs: 4, sm: 8, md: 16, lg: 24, xl: 32 } as const;
