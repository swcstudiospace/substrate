/**
 * Shared deep-clone fallback for values `structuredClone` rejects (F-188):
 * the one implementation used by `withInferredDegraded` (`docs-search.ts`)
 * and `cloneRagResult` (`mcp.ts`), so fixes land in a single place.
 *
 * Preserves prototypes, every own key by descriptor (symbol/non-enumerable
 * and accessors included), shared/cyclic references, slot-bearing built-ins
 * as real instances, and wrapped functions — a holder mutating the clone
 * must never reach the source graph.
 */
export function deepCloneValue(value: unknown): unknown {
	const seen = new WeakMap<object, unknown>();
	// Reverse of `seen` (copy→source): lets an accessor wrapper tell a value already
	// read from the copy's graph (return as-is) from one read from the source graph
	// (map through `deep` to its copy), instead of re-cloning copy-graph values.
	const copyToSource = new WeakMap<object, unknown>();
	const registeredCopies: object[] = [];
	const register = (source: object, copy: unknown): void => {
		if (copy === null || (typeof copy !== "object" && typeof copy !== "function")) return;
		seen.set(source, copy);
		copyToSource.set(copy as object, source);
		registeredCopies.push(copy as object);
	};
	// F-187: WeakRef/ArrayBufferView copies are registered under a placeholder
	// instance before recursing into their target/buffer (whose graphs may
	// reference back to them); a re-entrant reference resolves to the
	// placeholder. Once the final instance exists, this rewrites every data
	// reference a copy registered during that recursion still holds to the
	// placeholder, so shared-reference identity is preserved (one copy per
	// source object) instead of two distinct copies.
	const replacePlaceholder = (placeholder: object, finalCopy: object): void => {
		for (const copy of [...registeredCopies]) {
			if (copy === placeholder || copy === finalCopy) continue;
			if (copy instanceof Map) {
				const entries = [...copy.entries()];
				if (!entries.some(([k, v]) => k === placeholder || v === placeholder)) continue;
				copy.clear();
				for (const [k, v] of entries) copy.set(k === placeholder ? finalCopy : k, v === placeholder ? finalCopy : v);
			} else if (copy instanceof Set) {
				const values = [...copy.values()];
				if (!values.some((v) => v === placeholder)) continue;
				copy.clear();
				for (const v of values) copy.add(v === placeholder ? finalCopy : v);
			} else {
				for (const key of Reflect.ownKeys(copy)) {
					const desc = Object.getOwnPropertyDescriptor(copy, key);
					if (desc && "value" in desc && desc.value === placeholder) {
						try {
							Object.defineProperty(copy, key, { ...desc, value: finalCopy });
						} catch {
							// Non-configurable copy property: the final instance still stands in `seen`.
						}
					}
				}
			}
		}
	};
	// Copy every own key (string, symbol, non-enumerable) by descriptor —
	// data values deep-cloned, accessors preserved as accessors — instead of
	// `Object.entries`, which drops symbol/non-enumerable keys and invokes getters.
	const copyOwn = (copy: object, source: object, skipLength = false): void => {
		for (const key of Reflect.ownKeys(source)) {
			if (skipLength && key === "length") continue;
			const desc = Object.getOwnPropertyDescriptor(source, key);
			if (!desc) continue;
			if ("value" in desc) {
				Object.defineProperty(copy, key, { ...desc, value: deep(desc.value) });
			} else {
				// Never pass an accessor through unchanged — a getter returning
				// the source object (or another value from its graph) would share
				// that graph by reference. Wrap both halves symmetrically around
				// the receiver: call the original with the copy as `this` (so a
				// this-based pair round-trips through the copy's own backing
				// fields, and closure-backed pairs behave as before), then map a
				// source-graph result through `deep` (`seen` already maps
				// source→copy, so a self-reference resolves to the copy) while
				// returning a copy-graph result as-is. When the receiver call
				// throws a private-slot error — a private-field accessor on a
				// copy created without private slots — fall back to a per-copy
				// shadow slot (getter: the deep-cloned source value; setter: the
				// cloned value written), so reads/writes round-trip on the copy
				// instead of throwing or reaching the source. Any other error is
				// a legitimate getter/setter failure and propagates.
				const { get, set } = desc;
				let shadow: unknown;
				let hasShadow = false;
				const isPrivateSlotError = (err: unknown): boolean => err instanceof TypeError && /(?:Cannot (?:read|write|access) private (?:member|method|property|field)|private (?:member|method|property|field) #[^\s]+ (?:is not defined|was not found)|#[^\s]* (?:is not defined|was accessed without a receiver))/.test(err.message);
				const mapResult = (result: unknown): unknown => {
					if (result === null || (typeof result !== "object" && typeof result !== "function")) return result;
					if (copyToSource.has(result)) return result;
					return deep(result);
				};
				const receiverOf = (self: unknown): object => (self !== null && (typeof self === "object" || typeof self === "function") ? (self as object) : copy);
				// Never probe the getter at clone time — that would invoke user
				// getters (side effects, half-built receiver) for a value that
				// may never be read. Private-slot detection is lazy, on first
				// actual read/write through the wrapper below, using only the
				// tight engine-message match above (a legitimate TypeError
				// mentioning "private" propagates instead of being shadowed).
				Object.defineProperty(copy, key, {
					enumerable: desc.enumerable,
					configurable: desc.configurable,
					...(get
						? {
								get: function (this: unknown) {
									let result: unknown;
									try {
										result = get.call(receiverOf(this));
									} catch (err) {
										if (!isPrivateSlotError(err)) throw err;
										if (!hasShadow) {
											shadow = mapResult(get.call(source));
											hasShadow = true;
										}
										return shadow;
									}
									return mapResult(result);
								},
							}
						: {}),
					...(set
						? {
								set: function (this: unknown, value: unknown) {
									// A value already in the copy graph stays as-is
									// (mapResult), preserving identity instead of re-cloning.
									const cloned = mapResult(value);
									try {
										set.call(receiverOf(this), cloned);
									} catch (err) {
										if (!isPrivateSlotError(err)) throw err;
										shadow = cloned;
										hasShadow = true;
									}
								},
							}
						: {}),
				});
			}
		}
	};
	// F-183: rebuild a bare real instance of a native value whose
	// structuredClone threw (typically an uncloneable own property such as a
	// function) — without ever mutating the source. The previous fallback
	// listed own properties for removal but removed none, then retried the
	// same failing structuredClone and ended in an Object.create shell with
	// no internal slots. Known natives are reconstructed from their intrinsic
	// state; anything else goes through its native constructor (with the
	// source, then with no arguments). Own properties are overlaid by the
	// caller via copyOwn, so the result is a real instance, not a shell.
	const bareNativeInstance = (source: object, nativeCtor: (new (...args: never[]) => object) | undefined): unknown => {
		const tag = Object.prototype.toString.call(source);
		const globals = globalThis as unknown as {
			Headers?: new (init?: unknown) => object;
			FormData?: new () => { append(name: string, value: unknown): void };
			File?: new (parts: unknown[], name: string, options?: { type?: string; lastModified?: number }) => object;
		};
		const tryMake = (make: () => unknown): unknown => {
			try {
				const candidate = make();
				if (candidate === null || (typeof candidate !== "object" && typeof candidate !== "function")) return undefined;
				if (Object.prototype.toString.call(candidate) === tag) return candidate;
				if (nativeCtor !== undefined) {
					try {
						if (candidate instanceof nativeCtor) return candidate;
					} catch {
						// Fall through to the next candidate.
					}
				}
			} catch {
				// Fall through to the next candidate.
			}
			return undefined;
		};
		let made: unknown;
		if (typeof URL !== "undefined" && source instanceof URL) made = tryMake(() => new URL(source.href));
		else if (typeof URLSearchParams !== "undefined" && source instanceof URLSearchParams) made = tryMake(() => new URLSearchParams(source.toString()));
		else if (globals.Headers !== undefined && source instanceof globals.Headers) made = tryMake(() => new globals.Headers!(source));
		else if (globals.FormData !== undefined && source instanceof globals.FormData) {
			made = tryMake(() => {
				const copy = new globals.FormData!();
				for (const [name, value] of (source as { entries(): Iterable<[string, unknown]> }).entries()) copy.append(name, value);
				return copy;
			});
		} else if (typeof Blob !== "undefined" && source instanceof Blob) {
			const blob = source as Blob & { name?: string; lastModified?: number };
			made = globals.File !== undefined && source instanceof globals.File
				? tryMake(() => new globals.File!([blob.slice(0, blob.size, blob.type)], blob.name ?? "", { type: blob.type, lastModified: blob.lastModified }))
				: tryMake(() => blob.slice(0, blob.size, blob.type));
		} else if (source instanceof Error) made = tryMake(() => new Error(source.message));
		else if (tag === "[object String]" || tag === "[object Number]" || tag === "[object Boolean]" || tag === "[object BigInt]" || tag === "[object Symbol]") made = tryMake(() => Object((source as { valueOf(): unknown }).valueOf()));
		if (made !== undefined) return made;
		const cloneFn = (source as { clone?: unknown }).clone;
		if (typeof cloneFn === "function") {
			made = tryMake(() => cloneFn.call(source));
			if (made !== undefined) return made;
		}
		if (nativeCtor !== undefined) {
			made = tryMake(() => Reflect.construct(nativeCtor, [source]));
			if (made !== undefined) return made;
			made = tryMake(() => Reflect.construct(nativeCtor, []));
			if (made !== undefined) return made;
		}
		return undefined;
	};
	const deep = (value: unknown): unknown => {
		if (value === null || (typeof value !== "object" && typeof value !== "function")) return value;
		const prior = seen.get(value as object);
		if (prior !== undefined) return prior;
		if (typeof value === "function") {
			// Never return a function by reference — wrap it so its own
			// properties are deep-cloned and mutation cannot reach the source.
			const fnCopy = function (this: unknown, ...args: unknown[]) {
				const mapArg = (a: unknown): unknown => (a !== null && (typeof a === "object" || typeof a === "function") ? (copyToSource.has(a as object) ? a : deep(a)) : a);
				const mapped = args.map(mapArg);
				const self = this !== null && (typeof this === "object" || typeof this === "function") ? this : undefined;
				const receiver = self === undefined ? undefined : copyToSource.has(self as object) ? self : seen.has(self as object) ? deep(self) : self;
				if (new.target) return Reflect.construct(value as new (...a: unknown[]) => object, mapped, new.target);
				const out = (value as (...a: unknown[]) => unknown).apply(receiver, mapped);
				return out !== null && (typeof out === "object" || typeof out === "function") ? (copyToSource.has(out as object) ? out : deep(out)) : out;
			};
			register(value, fnCopy);
			try {
				copyOwn(fnCopy, value);
			} catch {
				// The forwarding wrapper already stands isolated.
			}
			return fnCopy;
		}
		const proto = Object.getPrototypeOf(value) as object | null;
		const tag = Object.prototype.toString.call(value);
		if (Array.isArray(value)) {
			// Keep length/holes and any extra own properties on the array.
			const copy: unknown[] = new Array(value.length);
			// Restore an Array subclass prototype, as the slot-built-in branch does.
			if (Object.getPrototypeOf(copy) !== proto) Object.setPrototypeOf(copy, proto);
			register(value, copy);
			copyOwn(copy, value, true);
			return copy;
		}
		// F-184: primitive wrapper objects (String/Number/Boolean/BigInt/Symbol)
		// structuredClone to a primitive, so registering that result in the
		// WeakMap `seen` threw and aborted the whole clone. Rebuild the
		// wrapper directly and register it before overlaying own properties.
		if (value instanceof String || value instanceof Number || value instanceof Boolean || tag === "[object BigInt]" || tag === "[object Symbol]") {
			const copy = Object((value as { valueOf(): unknown }).valueOf());
			try {
				if (Object.getPrototypeOf(copy) !== proto) Object.setPrototypeOf(copy, proto);
			} catch {
				// The reconstructed wrapper already stands.
			}
			register(value, copy);
			try {
				copyOwn(copy, value);
			} catch {
				// The reconstructed wrapper already stands.
			}
			return copy;
		}
		// Slot-bearing built-ins must be reconstructed as real instances —
		// an `Object.create(proto)` shell has no [[DateValue]]/Map slots and is corrupt.
		if (value instanceof Date || value instanceof RegExp || value instanceof Map || value instanceof Set || value instanceof ArrayBuffer || (typeof SharedArrayBuffer !== "undefined" && value instanceof SharedArrayBuffer) || ArrayBuffer.isView(value) || value instanceof Error || tag === "[object Promise]" || tag === "[object WeakMap]" || tag === "[object WeakSet]" || tag === "[object WeakRef]") {
			// Reconstruct every slot-bearing native as a real instance through
			// `deep`/`seen`, never via a per-value structuredClone outside the
			// registry (which duplicates shared refs) — except Error below,
			// whose clone carries no graph references.
			if (tag === "[object WeakRef]") {
				const target = (value as { deref(): unknown }).deref();
				let copy: unknown;
				// F-186: a function target is a valid WeakRef target and is
				// deep-cloned like any other object target, not replaced with {}.
				// F-187: register a placeholder WeakRef before recursing into the
				// target, then swap in the final WeakRef and rewrite placeholder
				// references the target graph captured (see replacePlaceholder).
				if (target !== null && (typeof target === "object" || typeof target === "function")) {
					const placeholder = new WeakRef<object>({});
					register(value, placeholder);
					const clonedTarget = deep(target);
					const finalRef = new WeakRef(clonedTarget as object);
					register(value, finalRef);
					replacePlaceholder(placeholder, finalRef);
					copy = finalRef;
				} else {
					copy = new WeakRef<object>({});
				}
				try {
					if (Object.getPrototypeOf(copy as object) !== proto) Object.setPrototypeOf(copy as object, proto);
				} catch {
					// The reconstructed instance already stands.
				}
				register(value, copy);
				try {
					copyOwn(copy as object, value);
				} catch {
					// The reconstructed instance already stands.
				}
				return copy;
			}
			if (ArrayBuffer.isView(value)) {
				const makeView = (buffer: ArrayBuffer): unknown => value instanceof DataView ? new DataView(buffer, value.byteOffset, value.byteLength) : new (proto?.constructor as new (b: ArrayBuffer, o: number, l: number) => ArrayBufferView)(buffer, value.byteOffset, (value as { length: number }).length);
				let copy: unknown;
				// F-187: register a placeholder view over a scratch buffer
				// before recursing into the real buffer, then swap in the view
				// over the cloned buffer and rewrite placeholder references.
				let placeholderView: unknown;
				try {
					placeholderView = makeView(new ArrayBuffer(value.byteLength));
				} catch {
					placeholderView = undefined;
				}
				if (placeholderView !== undefined) {
					register(value, placeholderView);
					const bufferCopy = deep(value.buffer) as ArrayBuffer;
					const finalView = makeView(bufferCopy);
					register(value, finalView);
					replacePlaceholder(placeholderView as object, finalView as object);
					copy = finalView;
				} else {
					copy = makeView(deep(value.buffer) as ArrayBuffer);
				}
				try {
					if (Object.getPrototypeOf(copy as object) !== proto) Object.setPrototypeOf(copy as object, proto);
				} catch {
					// The reconstructed instance already stands.
				}
				register(value, copy);
				try {
					copyOwn(copy as object, value, true);
				} catch {
					// Slot-backed own keys (e.g. a view's length) reject redefinition.
				}
				return copy;
			}
			let copy: unknown;
			if (value instanceof Date) copy = new Date(value.getTime());
			else if (value instanceof RegExp) copy = new RegExp(value.source, value.flags);
			else if (value instanceof Map) copy = new Map();
			else if (value instanceof Set) copy = new Set();
			else if (value instanceof ArrayBuffer || (typeof SharedArrayBuffer !== "undefined" && value instanceof SharedArrayBuffer)) copy = (value as ArrayBuffer).slice(0);
			else if (tag === "[object WeakMap]") copy = new WeakMap();
			else if (tag === "[object WeakSet]") copy = new WeakSet();
			else if (tag === "[object Promise]") copy = new Promise((resolve, reject) => {
				(value as Promise<unknown>).then(resolve, reject);
			});
			else if (value instanceof Error) {
				try {
					copy = structuredClone(value);
				} catch {
					// F-183: a real Error instance (message/name intrinsic), never a shell.
					copy = bareNativeInstance(value, Error as new (...args: never[]) => object) ?? Object.create(proto);
				}
			} else copy = structuredClone(value);
			try {
				if (Object.getPrototypeOf(copy as object) !== proto) Object.setPrototypeOf(copy as object, proto);
			} catch {
				// The reconstructed instance already stands.
			}
			register(value, copy);
			if (value instanceof Map) for (const [k, v] of value) (copy as Map<unknown, unknown>).set(deep(k), deep(v));
			if (value instanceof Set) for (const v of value) (copy as Set<unknown>).add(deep(v));
			try {
				copyOwn(copy as object, value, ArrayBuffer.isView(value));
			} catch {
				// Slot-backed own keys (e.g. a view's length) reject redefinition.
			}
			return copy;
		}
		if (proto !== Object.prototype && proto !== null) {
			// Never share a non-plain nested value with the input, and never hand
			// it to `structuredClone` on its own — that drops its prototype and its
			// symbol/non-enumerable/accessor properties, and objects inside it are not
			// registered in `seen`, so a nested value shared with the rest of the reply
			// would be duplicated. Preservation must not depend on whether this value
			// happens to be uncloneable: always rebuild it here by descriptor on
			// the same prototype, through `deep`, so shared references stay shared.
			// The exception is a value whose nearest own `constructor` is native
			// (Promise, WeakMap, URL, direct Error, ...): an `Object.create` shell has no
			// internal slots and is corrupt, so structured-clone it as a real instance
			// (overlaying own properties by descriptor), or — if even that throws —
			// rebuild a bare real instance from its intrinsic state (F-183).
			let native = false;
			let nativeCtor: (new (...args: never[]) => object) | undefined;
			for (let p: object | null = proto; p !== null && p !== Object.prototype; p = Object.getPrototypeOf(p) as object | null) {
				// Only an own `constructor` counts, and a throwing
				// constructor getter must not abort the whole clone — skip that level.
				// Do not stop at a JS subclass constructor — keep walking to a
				// native base (URL/TypedArray/Error/...), whose slots an
				// `Object.create` shell cannot carry; the clone below restores this
				// value's own prototype, so subclass identity survives.
				const desc = Object.getOwnPropertyDescriptor(p, "constructor");
				if (!desc) continue;
				// Never invoke a constructor getter at clone time, and never
				// treat `Object` as a native base — every value is an Object
				// instance, so that would misclassify rebuildable JS values.
				if (!("value" in desc)) continue;
				const ctor: unknown = desc.value;
				if (typeof ctor !== "function" || ctor === Object) continue;
				// A JS function merely mentioning "[native code]" in its source
				// is not native — require the exact native-function shape, and that
				// this value really is an instance of it (a spoofed prototype
				// constructor must not misclassify a rebuildable JS value).
				let isNativeCtor = false;
				try {
					isNativeCtor = /^function\s+[\w$]+\([^)]*\)\s*\{\s*\[native code\]\s*\}$/.test(Function.prototype.toString.call(ctor));
				} catch {
					isNativeCtor = false;
				}
				if (!isNativeCtor) continue;
				try {
					if (!(value instanceof (ctor as new (...args: never[]) => object))) continue;
				} catch {
					continue;
				}
				native = true;
				nativeCtor = ctor as new (...args: never[]) => object;
				break;
			}
			if (native) {
				let copy: unknown;
				let cloned = false;
				try {
					const result = structuredClone(value);
					// F-184: a wrapper structuredClones to a primitive; never
					// register a primitive in `seen` — rebuild it instead.
					if (result !== null && (typeof result === "object" || typeof result === "function")) {
						copy = result;
						cloned = true;
					}
				} catch {
					cloned = false;
				}
				if (!cloned) {
					// F-183: structuredClone failed (e.g. this native carries an
					// uncloneable own property). Rebuild a bare real instance
					// from intrinsic state — never mutating the source and never
					// retrying the same failing clone — then overlay cloned own
					// properties by descriptor below.
					copy = bareNativeInstance(value, nativeCtor) ?? Object.create(proto);
				}
				// A JS subclass/spoofed-prototype clone comes back as the
				// native base instance — restore this value's own prototype.
				try {
					if (Object.getPrototypeOf(copy as object) !== proto) Object.setPrototypeOf(copy as object, proto);
				} catch {
					// The reconstructed instance already stands.
				}
				register(value, copy);
				try {
					copyOwn(copy as object, value);
				} catch {
					// Some slot-bearing copies reject redefinition of slot-backed
					// own keys; the reconstructed instance already stands.
				}
				return copy;
			}
			const copy: Record<string | symbol, unknown> = Object.create(proto) as Record<string | symbol, unknown>;
			register(value, copy);
			copyOwn(copy, value);
			return copy;
		}
		const copy: Record<string | symbol, unknown> = proto === null ? (Object.create(null) as Record<string | symbol, unknown>) : {};
		register(value, copy);
		copyOwn(copy, value);
		return copy;
	};
	return deep(value);
}
