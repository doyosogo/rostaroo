import { useEffect, useRef } from 'react'
import type { ReactNode } from 'react'

export function ReviewHeading({
  id,
  children,
}: {
  id: string
  children: ReactNode
}) {
  const heading = useRef<HTMLHeadingElement>(null)

  useEffect(() => {
    heading.current?.focus()
  }, [])

  return (
    <h3 ref={heading} id={id} tabIndex={-1} className="font-serif text-2xl">
      {children}
    </h3>
  )
}
