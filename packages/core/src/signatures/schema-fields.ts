import type { TypeDefinition } from "../primitives/type";

const schemaType = Symbol("dsts.schemaType");
type SchemaField = readonly [name: string, schema: object];
const schemaFields = Symbol("dsts.schemaFields");

interface SchemaMetadata {
  readonly [schemaType]?: TypeDefinition;
  readonly [schemaFields]?: readonly SchemaField[];
}

export function setSchemaType(schema: object, type: TypeDefinition): void {
  Object.defineProperty(schema, schemaType, { value: type });
}

export function inheritSchemaType(schema: object, source: object): void {
  const type = getSchemaType(source);
  if (type) {
    setSchemaType(schema, type);
  }
}

export function setSchemaFields(schema: object, fields: readonly SchemaField[]): void {
  const snapshot = Object.freeze(fields.map(([name, field]) => Object.freeze([name, field] as const)));
  Object.defineProperty(schema, schemaFields, { value: snapshot });
}

export function extendSchemaFields(schema: object, base: object, field: SchemaField, prepend: boolean): void {
  const previous = getSchemaFields(base) ?? [];
  setSchemaFields(schema, prepend ? [field, ...previous] : [...previous, field]);
}

export function getSchemaFields(schema: object): readonly SchemaField[] | undefined {
  return Object.hasOwn(schema, schemaFields) ? (schema as SchemaMetadata)[schemaFields] : undefined;
}

export function getSchemaType(schema: object): TypeDefinition | undefined {
  return Object.hasOwn(schema, schemaType) ? (schema as SchemaMetadata)[schemaType] : undefined;
}

export function fieldsOfType(schema: object, type: TypeDefinition): string[] {
  return (getSchemaFields(schema) ?? [])
    .filter(([, field]) => getSchemaType(field) === type)
    .map(([name]) => name);
}
