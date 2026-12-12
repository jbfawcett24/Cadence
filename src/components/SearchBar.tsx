import { css } from "@emotion/react"
import { theme } from "./theme"

interface SearchBarProps {
  value: string
  onChange: (value: string) => void
}

export default function SearchBar({ value, onChange }: SearchBarProps) {
  return (
    <input
      css={css`
        border-radius: ${theme.radii.round};
        box-shadow: ${theme.shadows.pressed};
        border: none;
        min-height: 40px;
        min-width: 350px;
        padding: ${theme.spacing.medium};
      `}
      type="text"
      aria-label="Search library"
      placeholder="Search library"
      value={value}
      onChange={(event) => onChange(event.target.value)}
    />
  )
}
