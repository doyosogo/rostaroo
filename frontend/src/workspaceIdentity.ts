export function accountName(email: string) {
  return email.split('@')[0].replace(/[._-]+/g, ' ')
}

export function accountInitials(email: string) {
  return accountName(email)
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0].toUpperCase())
    .join('')
}
