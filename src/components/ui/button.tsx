import { Slot } from '@radix-ui/react-slot'
import { cva, type VariantProps } from 'class-variance-authority'
import { twMerge } from 'tailwind-merge'
import { clsx } from 'clsx'
import type { ComponentProps } from 'react'
const buttonVariants = cva(
  'btn inline-flex shrink-0 items-center justify-center whitespace-nowrap font-medium gap-2 transition-colors disabled:pointer-events-none disabled:opacity-45',
  {
    variants: {
      variant: { default: 'primary', outline: 'outline-btn', ghost: 'ghost', danger: 'danger' },
      size: { default: 'h-9 px-4', sm: 'h-8 px-3', icon: 'size-8' },
    },
    defaultVariants: { variant: 'outline', size: 'default' },
  },
)
export function Button({
  className,
  variant,
  size,
  asChild,
  ...props
}: ComponentProps<'button'> & VariantProps<typeof buttonVariants> & { asChild?: boolean }) {
  const Comp = asChild ? Slot : 'button'
  return <Comp className={twMerge(clsx(buttonVariants({ variant, size }), className))} {...props} />
}
