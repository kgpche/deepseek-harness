/**
 * The shared file operations run on this machine with its native publication hooks, plus the local-only windowed and
 * streamed reads. Streams decode incrementally, so they apply the text rules of {@link fileOperation} chunk by chunk.
 * @module @deepseek-ai/dsh-fs-local/fsio
 */

import { randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import { basename } from 'node:path'
import { homedir } from 'node:os'
import { FsError, type FsTargetKey, fsErrorFromErrno } from '@deepseek-ai/dsh-fs'
import {
  fileOperation, fileOperationError,
  type FileOperationHooks, type FileOperationRequest, type FileOperationResults,
} from '@deepseek-ai/dsh-util-file-operations'
import { copyFileDaclWin32, replaceFileWin32 } from './win32.ts'

/** A resolved local path: the absolute path shown to callers and its realpath identity. */
export interface LocalTarget {
  /** Absolute path (symlinks not resolved) — used for display. */
  displayPath: string
  /** Realpath identity — used as the stable target key and the I/O path. */
  targetKey: FsTargetKey
}

/**
 * The private staging directory of one publication: this process and a fresh UUID, so two writers of the same target
 * never stage into one directory.
 * @param path - the publication target.
 * @returns the directory name, relative to the target's directory.
 */
function stagingDirectoryName(path: string): string {
  return `.${basename(path)}.${process.pid}.${randomUUID()}.tmpdir`
}

/**
 * The staged file inside {@link stagingDirectoryName}.
 * @param path - the publication target.
 * @returns the file name, relative to the staging directory.
 */
function stagingFileName(path: string): string {
  return `${basename(path)}.tmp`
}

/**
 * Run one shared file operation on this machine. Win32 security-preserving replacement and this process's staging
 * names are the local defaults; `hooks` override them and supply test hooks.
 * @param request - the operation.
 * @param signal - cancels the operation at its checkpoints (`FS_ABORTED`).
 * @param hooks - native publication steps and test hooks.
 * @returns the operation's result.
 * @throws FsError for every filesystem failure; defects reject unchanged.
 */
export async function localFileOperation<R extends FileOperationRequest>(
  request: R, signal?: AbortSignal, hooks: FileOperationHooks = {},
): Promise<FileOperationResults[R['op']]> {
  try {
    return await fileOperation(request, {
      fs, path, platform: process.platform, cwd: process.cwd(),
      hooks: {
        tempDirName: stagingDirectoryName, tempName: stagingFileName,
        copyFileDacl: copyFileDaclWin32, replaceFile: replaceFileWin32, ...hooks,
      },
      ...signal === undefined ? {} : { signal },
    })
  } catch (error) {
    throw fileOperationError(error)
  }
}

/**
 * Replace a leading `~` with the host user's home directory in a caller-supplied path.
 * `~/` is recognized on every platform and `~\` only on Windows; `~user` and later `~`
 * segments stay literal. The rest of the spelling is kept so parent traversal still resolves physically.
 * @param requested - requested path from a model, plugin, or other caller; never a directory entry name.
 * @returns the path with its home prefix replaced, or `requested` unchanged.
 */
export function expandHomePrefix(requested: string): string {
  /* v8 ignore next -- Native Windows tests cover the `~\` prefix; POSIX keeps it literal. */
  if (requested === '~' || requested.startsWith('~/') || (process.platform === 'win32' && requested.startsWith('~\\'))) return `${homedir()}${requested.slice(1)}`
  return requested
}

function throwIfAborted(signal: AbortSignal | undefined, verb: string): void {
  if (signal?.aborted) throw new FsError(`${verb} aborted`, 'FS_ABORTED')
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError'
}

// --- Windowed and streamed reads ---

async function statRegularFile(target: LocalTarget, signal?: AbortSignal): Promise<void> {
  throwIfAborted(signal, 'read')
  let info
  try {
    info = await fs.stat(target.targetKey)
  } catch (error: unknown) {
    throw fsErrorFromErrno('read', target.displayPath, error)
  }
  if (!info.isFile()) throw new FsError(`cannot read "${target.displayPath}": not a regular file`, 'FS_NOT_REGULAR_FILE')
}

/**
 * Read the bytes at `[offset, offset + length)` of a regular file with no
 * decoding or binary rejection. The window is the bound: the stream opens at
 * `offset` and closes after `length` bytes, so no more than the window is ever
 * buffered whatever the file's size; a window at or past the end is empty.
 * @param target - the resolved file to read.
 * @param range - `offset`, the 0-based first byte, and `length`, the largest byte count.
 * @param signal - aborts the read (`FS_ABORTED`).
 * @returns the window's bytes, at most `length` long.
 */
export async function readByteWindow(
  target: LocalTarget,
  range: { offset: number; length: number },
  signal?: AbortSignal,
): Promise<Uint8Array> {
  await statRegularFile(target, signal)
  if (range.length === 0) return new Uint8Array(0)
  const stream = createReadStream(target.targetKey, {
    start: range.offset,
    end: range.offset + range.length - 1,
    ...signal ? { signal } : {},
  })
  const chunks: Buffer[] = []
  let bytes = 0
  try {
    for await (const chunk of stream as AsyncIterable<Buffer>) {
      chunks.push(chunk)
      bytes += chunk.length
    }
  } catch (error: unknown) {
    /* v8 ignore next -- a mid-stream abort needs cancellation racing an active read; pre-abort is deterministic. */
    if (isAbortError(error)) throw new FsError('read aborted', 'FS_ABORTED')
    /* v8 ignore next -- needs a permission fault after a successful stat; Windows chmod cannot deny reads, POSIX covers it. */
    throw fsErrorFromErrno('read', target.displayPath, error)
  }
  return Buffer.concat(chunks, bytes)
}

/**
/** Bytes a byte order mark needs before every supported mark can be ruled out. */
const BOM_SNIFF_BYTES = 4

/** A decided reading of a file's leading bytes. */
export type TextDeclaration =
  | {
    readonly kind: 'text'
    /** WHATWG decoder label for the body that follows the mark. */
    readonly encoding: 'utf-8' | 'utf-16le' | 'utf-16be'
    /** Bytes the mark occupies; the decoded text starts after them. */
    readonly bomBytes: number
  }
  | { readonly kind: 'utf32le' }
  | { readonly kind: 'undecided' }

/**
 * The encoding a file's leading bytes declare. A byte order mark is
 * authoritative: it names the encoding and its body decodes by it alone. No
 * mark means UTF-8, exactly as before, so unmarked bytes never change meaning.
 * @param prefix - the file's leading bytes, however few have arrived.
 * @param final - whether `prefix` is the whole file.
 * @returns the declaration, or `undecided` while fewer bytes than a remaining
 *   mark needs have arrived and more may still come.
 */
export function textDeclaration(prefix: Uint8Array, final: boolean): TextDeclaration {
  const at = (index: number): number | undefined => index < prefix.length ? prefix[index] : undefined
  if (at(0) === 0xef && at(1) === 0xbb && at(2) === 0xbf) return { kind: 'text', encoding: 'utf-8', bomBytes: 3 }
  if (at(0) === 0xff && at(1) === 0xfe) {
    // FF FE 00 00 is UTF-32LE, whose body this reader cannot decode.
    if (at(2) === 0 && at(3) === 0) return { kind: 'utf32le' }
    return { kind: 'text', encoding: 'utf-16le', bomBytes: 2 }
  }
  if (at(0) === 0xfe && at(1) === 0xff) return { kind: 'text', encoding: 'utf-16be', bomBytes: 2 }
  // A shorter prefix may still grow into a mark; a final one cannot.
  if (!final && prefix.length < BOM_SNIFF_BYTES
    && (at(0) === undefined || at(0) === 0xef || at(0) === 0xff || at(0) === 0xfe)) return { kind: 'undecided' }
  return { kind: 'text', encoding: 'utf-8', bomBytes: 0 }
}

/** Refuse the one declared encoding no decoder here reads. */
function unsupportedUtf32(displayPath: string): FsError {
  return new FsError(`cannot read "${displayPath}": UTF-32 text is not supported`, 'FS_NOT_TEXT')
}

/**
 * Decode one chunk of a UTF-16 body, or finish its decoder when `chunk` is absent.
 * @param decoder - the stream's fatal UTF-16 decoder, which carries a code unit split across chunks.
 * @param chunk - the next bytes of the body, or nothing at the end of the stream.
 * @param displayPath - path the error names.
 * @returns the chunk's decoded text.
 * @throws FsError `FS_NOT_TEXT` when the body is not valid in its declared encoding.
 */
function decodeChunk(decoder: TextDecoder, chunk: Uint8Array | undefined, displayPath: string): string {
  try {
    return chunk ? decoder.decode(chunk, { stream: true }) : decoder.decode()
  } catch (error: unknown) {
    /* v8 ignore next 2 -- TextDecoder({fatal}) only throws TypeError on invalid bytes; any other throw is an unreachable runtime fault. */
    if (!(error instanceof TypeError)) throw error
    throw new FsError(`cannot read "${displayPath}": invalid text encoding`, 'FS_NOT_TEXT')
  }
}

/**
 * Stream a whole regular text file as decoded text chunks: the text rules of a whole-file read (regular-file check,
 * NUL rejection in the leading sample, UTF-8 validation) applied across chunks by the shared text operation, never
 * holding the whole file. A byte order mark naming UTF-16 LE or BE declares the file's encoding instead: the shared
 * text operation reads UTF-8 only, so a declared UTF-16 body is decoded here, past its mark and without the NUL
 * sample, because plain UTF-16 text carries NUL code units. UTF-32 is refused.
 * @param target - the resolved file to stream.
 * @param signal - aborts the stream, including between chunks (`FS_ABORTED`).
 * @returns decoded text chunks in file order; chunk boundaries carry no meaning.
 */
export async function* streamWholeText(target: LocalTarget, signal?: AbortSignal): AsyncIterable<string> {
  await statRegularFile(target, signal)
  const stream = createReadStream(target.targetKey, signal ? { signal } : {})
  // One iterator reads the stream, so it pauses after the bytes a mark needs and resumes in the same pass.
  const chunks = (stream as AsyncIterable<Buffer>)[Symbol.asyncIterator]()
  try {
    // Hold the first bytes back until every supported mark can be ruled out; a
    // shorter file declares itself at its end.
    const held: Buffer[] = []
    let heldBytes = 0
    let done = false
    while (heldBytes < BOM_SNIFF_BYTES) {
      const next = await chunks.next()
      if (next.done) { done = true; break }
      held.push(next.value)
      heldBytes += next.value.length
    }
    const prefix = Buffer.concat(held)
    const declaration = textDeclaration(prefix, done)
    if (declaration.kind === 'utf32le') throw unsupportedUtf32(target.displayPath)
    /* v8 ignore next -- the hold above ends with four bytes or the end of the file, which always decide. */
    if (declaration.kind === 'undecided') throw new Error('fsio: a sniffed declaration is always decided')
    // The body follows the mark, as the first chunk before the rest of the stream.
    const body = prefix.subarray(declaration.bomBytes)
    if (declaration.encoding === 'utf-8') {
      // The chunking stays local; the sample and UTF-8 rules are the shared per-step text operation.
      let tail: Uint8Array = new Uint8Array(0)
      // Offsets count from the file's first byte, so the sample is the one a whole-file read inspects.
      let offset = declaration.bomBytes
      const step = async (bytes: Uint8Array, final: boolean): Promise<string> => {
        const result = await localFileOperation({ op: 'text', bytes, tail, offset, final, display: target.displayPath })
        tail = result.tail
        offset += bytes.length
        return result.text
      }
      if (body.length > 0) yield await step(body, false)
      while (!done) {
        const next = await chunks.next()
        if (next.done) { done = true; break }
        yield await step(next.value, false)
      }
      // A character split across the end of the file is incomplete text, which this final step rejects.
      yield await step(new Uint8Array(0), true)
      return
    }
    const decoder = new TextDecoder(declaration.encoding, { fatal: true })
    if (body.length > 0) yield decodeChunk(decoder, body, target.displayPath)
    while (!done) {
      const next = await chunks.next()
      if (next.done) { done = true; break }
      yield decodeChunk(decoder, next.value, target.displayPath)
    }
    yield decodeChunk(decoder, undefined, target.displayPath)
  } catch (error: unknown) {
    /* v8 ignore next -- a mid-stream abort needs cancellation racing an active read; pre-abort is caught by throwIfAborted. */
    if (isAbortError(error)) throw new FsError('read aborted', 'FS_ABORTED')
    /* v8 ignore next -- needs a permission fault after a successful stat; Windows chmod cannot deny reads, POSIX covers it. */
    throw fsErrorFromErrno('read', target.displayPath, error)
  } finally {
    // A consumer that stops early, or a failure, leaves the stream's read pending, so the stream is closed here as
    // a `for await` over it would close it.
    stream.destroy()
  }
}
