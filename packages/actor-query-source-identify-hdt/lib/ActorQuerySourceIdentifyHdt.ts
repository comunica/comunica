import { QuerySourceRdfJs } from '@comunica/actor-query-source-identify-rdfjs';
import type { MediatorHttp } from '@comunica/bus-http';
import type { ActorHttpInvalidateListenable } from '@comunica/bus-http-invalidate';
import type { MediatorMergeBindingsContext } from '@comunica/bus-merge-bindings-context';
import type {
  IActionQuerySourceIdentify,
  IActorQuerySourceIdentifyOutput,
  IActorQuerySourceIdentifyArgs,
} from '@comunica/bus-query-source-identify';
import { ActorQuerySourceIdentify } from '@comunica/bus-query-source-identify';
import { KeysHttp, KeysInitQuery } from '@comunica/context-entries';
import type { IActorTest, TestResult } from '@comunica/core';
import { ActionContext, failTest, passTestVoid } from '@comunica/core';
import type { ComunicaDataFactory, IActionContext } from '@comunica/types';
import { BindingsFactory } from '@comunica/utils-bindings-factory';
import { HdtDocument } from 'hdt-js';

/**
 * A comunica HDT Query Source Identify Actor.
 * It identifies sources with the hdt type,
 * and sources without a type of which the path or URL path ends in `.hdt`.
 */
export class ActorQuerySourceIdentifyHdt extends ActorQuerySourceIdentify {
  public readonly mediatorHttp?: MediatorHttp;
  public readonly mediatorMergeBindingsContext: MediatorMergeBindingsContext;

  public constructor(args: IActorQuerySourceIdentifyHdtArgs) {
    super(args);
    this.mediatorHttp = args.mediatorHttp;
    this.mediatorMergeBindingsContext = args.mediatorMergeBindingsContext;
  }

  public async test(action: IActionQuerySourceIdentify): Promise<TestResult<IActorTest>> {
    // Nothing is awaited, so that this actor wins the race with the hypermedia actor after it
    const source = action.querySourceUnidentified;
    if (source.type === 'hdt') {
      if (typeof source.value !== 'string') {
        return failTest(`${this.name} received an invalid hdt query source.`);
      }
      return passTestVoid();
    }
    if (source.type === undefined && typeof source.value === 'string' &&
      ActorQuerySourceIdentifyHdt.hasHdtExtension(source.value)) {
      return passTestVoid();
    }
    return failTest(`${this.name} requires a single query source with hdt type, or without type and ending in .hdt.`);
  }

  /**
   * If the path of a file, or the path of an HTTP(S) URL, ends in `.hdt`.
   * @param value A path or a URL.
   */
  public static hasHdtExtension(value: string): boolean {
    if (ActorQuerySourceIdentifyHdt.isHttpUrl(value)) {
      return URL.canParse(value) && /\.hdt$/iu.test(new URL(value).pathname);
    }
    return /\.hdt$/iu.test(value);
  }

  /**
   * If the value is an HTTP(S) URL, case-insensitively.
   * @param value A path or a URL.
   */
  public static isHttpUrl(value: string): boolean {
    return /^https?:\/\//iu.test(value);
  }

  public async run(action: IActionQuerySourceIdentify): Promise<IActorQuerySourceIdentifyOutput> {
    const dataFactory: ComunicaDataFactory = action.context.getSafe(KeysInitQuery.dataFactory);
    const querySourceContext = action.querySourceUnidentified.context ?? new ActionContext();
    const document = await this.openDocument(
      <string> action.querySourceUnidentified.value,
      action.context.merge(querySourceContext),
      dataFactory,
    );
    return {
      querySource: {
        source: new QuerySourceRdfJs(
          document,
          dataFactory,
          await BindingsFactory.create(this.mediatorMergeBindingsContext, action.context, dataFactory),
        ),
        context: querySourceContext,
      },
    };
  }

  /**
   * Open an HDT file, or an HDT file on a server through HTTP range requests.
   * @param value A path or an HTTP(S) URL.
   * @param context The context for the HTTP requests.
   * @param dataFactory The factory for the terms of the document.
   */
  public openDocument(value: string, context: IActionContext, dataFactory: ComunicaDataFactory): Promise<HdtDocument> {
    if (ActorQuerySourceIdentifyHdt.isHttpUrl(value)) {
      // Identified sources are reused across queries, so requests must not stop with the query that opened it.
      const httpContext = context.delete(KeysHttp.httpAbortSignal);
      const mediatorHttp = this.mediatorHttp;
      return HdtDocument.fromUrl(value, {
        dataFactory,
        fetch: mediatorHttp ?
            (input, init) => mediatorHttp.mediate({ context: httpContext, input: <RequestInfo> input, init }) :
          undefined,
      });
    }
    return HdtDocument.fromFile(value, { dataFactory });
  }
}

export interface IActorQuerySourceIdentifyHdtArgs extends IActorQuerySourceIdentifyArgs {
  /**
   * The HTTP mediator, for HDT files on servers.
   * Without it, these files are requested with the global fetch function.
   */
  mediatorHttp?: MediatorHttp;
  /**
   * A mediator for creating binding context merge handlers
   */
  mediatorMergeBindingsContext: MediatorMergeBindingsContext;
  /**
   * @deprecated Ignored, as HDT documents are queried through the RDF/JS query source.
   */
  httpInvalidator?: ActorHttpInvalidateListenable;
  /**
   * @deprecated Ignored, as HDT documents are queried through the RDF/JS query source.
   */
  maxBufferSize?: number;
  /**
   * @deprecated Ignored, as HDT documents are queried through the RDF/JS query source.
   */
  pageSize?: number;
}
