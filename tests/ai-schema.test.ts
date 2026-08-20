import { describe, expect, it } from 'vitest';
import { createRegistry } from '../src/questions';
import { buildQuizSchema } from '../src/ai/schema';

/**
 * Guards the response schema against OpenAI's strict structured-output rules.
 *
 * These constraints are not expressible in TypeScript and only surface as a
 * 400 from the API, at the end of a round trip the user paid for — exactly the
 * kind of thing that should fail in CI instead. Every rule below corresponds to
 * an error the API actually returns.
 */

type Node = Record<string, unknown>;

const isRecord = (value: unknown): value is Node =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Visits every subschema reachable from `root`, depth first. */
function walk(root: unknown, visit: (node: Node, path: string) => void, path = '$'): void {
  if (!isRecord(root)) return;
  visit(root, path);

  if (isRecord(root.properties)) {
    for (const [key, child] of Object.entries(root.properties)) {
      walk(child, visit, `${path}.properties.${key}`);
    }
  }
  if (root.items !== undefined) walk(root.items, visit, `${path}.items`);
  if (Array.isArray(root.anyOf)) {
    root.anyOf.forEach((branch, i) => walk(branch, visit, `${path}.anyOf[${i}]`));
  }
}

const schema = buildQuizSchema(createRegistry().all());

describe('generation schema', () => {
  it('declares a type on every subschema', () => {
    const offenders: string[] = [];
    walk(schema, (node, path) => {
      // An `anyOf` wrapper is the one node that legitimately has no `type`.
      if (node.type === undefined && node.anyOf === undefined) offenders.push(path);
    });
    expect(offenders).toEqual([]);
  });

  it('forbids additional properties on every object', () => {
    const offenders: string[] = [];
    walk(schema, (node, path) => {
      if (node.type === 'object' && node.additionalProperties !== false) offenders.push(path);
    });
    expect(offenders).toEqual([]);
  });

  it('marks every property of every object as required', () => {
    const offenders: string[] = [];
    walk(schema, (node, path) => {
      if (node.type !== 'object' || !isRecord(node.properties)) return;
      const properties = Object.keys(node.properties).sort();
      const required = [...((node.required as string[]) ?? [])].sort();
      if (properties.join() !== required.join()) offenders.push(path);
    });
    expect(offenders).toEqual([]);
  });

  it('uses a typed single-member enum as the discriminator, never a bare const', () => {
    const branches = (schema.properties as Node).questions as Node;
    const variants = (branches.items as Node).anyOf as Node[];

    expect(variants).toHaveLength(5);
    for (const variant of variants) {
      const discriminator = (variant.properties as Node).type as Node;
      expect(discriminator.type).toBe('string');
      expect(discriminator.enum).toHaveLength(1);
      expect(discriminator.const).toBeUndefined();
    }
  });

  it('offers one variant per registered question type', () => {
    const registry = createRegistry();
    const variants = ((schema.properties as Node).questions as Node).items as Node;
    const declared = (variants.anyOf as Node[]).map(
      (variant) => ((variant.properties as Node).type as Node).enum as string[],
    );
    expect(declared.flat().sort()).toEqual(registry.keys().sort());
  });
});
