import { css } from "@emotion/react"
import { MagnifyingGlassIcon } from '@phosphor-icons/react'
import { theme } from "./theme"

interface SearchBarProps {
  value: string
  onChange: (value: string) => void
}

export default function SearchBar({ value, onChange }: SearchBarProps) {
  return (
    <label
      css={css`
        display: flex;
        align-items: center;
        gap: ${theme.spacing.small};
        border-radius: ${theme.radii.round};
        box-shadow: ${theme.shadows.pressed};
        border: none;
        min-height: 40px;
        min-width: 350px;
        padding: ${theme.spacing.medium};
        color: ${theme.colors.secondary};
        background: ${theme.colors.surface};

        input {
          width: 100%;
          border: 0;
          outline: 0;
          color: ${theme.colors.textPrimary};
          background: transparent;
          font: inherit;
        }
      `}
    >
      <MagnifyingGlassIcon aria-hidden="true" />
      <input
        type="text"
        aria-label="Search library"
        placeholder="Search library"
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  )
}
