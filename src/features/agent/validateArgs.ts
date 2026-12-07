/**
 * Validates tool arguments against the subset of JSON Schema the tool
 * catalog uses: type (incl. union with null), required, enum, pattern,
 * minLength/maxLength, minimum/maximum, minItems/maxItems, items,
 * properties, additionalProperties: false. Returns the first violation,
 * naming the field and the bound, or null (Requirement 3.6).
 */

type Schema = {
  readonly type?: string | readonly string[]
  readonly properties?: Readonly<Record<string, Schema>>
  readonly required?: readonly string[]
  readonly additionalProperties?: boolean
  readonly items?: Schema
  readonly enum?: readonly unknown[]
  readonly pattern?: string
  readonly minLength?: number
  readonly maxLength?: number
  readonly minimum?: number
  readonly maximum?: number
  readonly minItems?: number
  readonly maxItems?: number
}

export type ArgViolation = { readonly field: string; readonly message: string }

const typeOf = (value: unknown): string => {
  if (value === null) return 'null'
  if (Array.isArray(value)) return 'array'
  if (Number.isInteger(value)) return 'integer'
  return typeof value
}

const matchesType = (value: unknown, type: string): boolean => {
  const actual = typeOf(value)
  if (type === 'number') return actual === 'number' || actual === 'integer'
  return actual === type
}

const check = (value: unknown, schema: Schema, field: string): ArgViolation | null => {
  if (schema.type) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type as string]
    if (!types.some((t) => matchesType(value, t))) {
      return { field, message: `${field} must be ${types.join(' or ')}, got ${typeOf(value)}` }
    }
  }
  if (value === null) return null
  if (schema.enum && !schema.enum.includes(value)) {
    return { field, message: `${field} must be one of ${schema.enum.join(', ')}` }
  }
  if (typeof value === 'string') {
    const length = [...value].length
    if (schema.minLength !== undefined && length < schema.minLength) {
      return { field, message: `${field} must be at least ${schema.minLength} characters` }
    }
    if (schema.maxLength !== undefined && length > schema.maxLength) {
      return { field, message: `${field} must be at most ${schema.maxLength} characters (got ${length})` }
    }
    if (schema.pattern && !new RegExp(schema.pattern).test(value)) {
      return { field, message: `${field} must match ${schema.pattern}` }
    }
  }
  if (typeof value === 'number') {
    if (schema.minimum !== undefined && value < schema.minimum) return { field, message: `${field} must be ≥ ${schema.minimum}` }
    if (schema.maximum !== undefined && value > schema.maximum) return { field, message: `${field} must be ≤ ${schema.maximum}` }
  }
  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) {
      return { field, message: `${field} must have at least ${schema.minItems} items` }
    }
    if (schema.maxItems !== undefined && value.length > schema.maxItems) {
      return { field, message: `${field} must have at most ${schema.maxItems} items (got ${value.length})` }
    }
    if (schema.items) {
      for (let i = 0; i < value.length; i++) {
        const v = check(value[i], schema.items, `${field}[${i}]`)
        if (v) return v
      }
    }
  }
  if (typeOf(value) === 'object' && (schema.properties || schema.required)) {
    const obj = value as Record<string, unknown>
    for (const name of schema.required ?? []) {
      if (!(name in obj) || obj[name] === undefined) return { field: field ? `${field}.${name}` : name, message: `${name} is required` }
    }
    for (const [name, v] of Object.entries(obj)) {
      const sub = schema.properties?.[name]
      const path = field ? `${field}.${name}` : name
      if (!sub) {
        if (schema.additionalProperties === false) return { field: path, message: `unknown argument ${path}` }
        continue
      }
      const violation = check(v, sub, path)
      if (violation) return violation
    }
  }
  return null
}

export const validateArgs = (schema: Readonly<Record<string, unknown>>, args: unknown): ArgViolation | null =>
  check(args ?? {}, schema as Schema, '')
