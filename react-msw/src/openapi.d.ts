import type {
  Context,
  UnknownParams,
} from 'openapi-backend';

declare namespace Components {
    namespace Responses {
        export type Error = Schemas.Error;
    }
    namespace Schemas {
        export interface Error {
            message: string;
        }
        export interface NewPet {
            name: string;
            type: "cat" | "dog";
        }
        export interface Pet {
            id: number;
            name: string;
            type: "cat" | "dog";
        }
    }
}
declare namespace Paths {
    namespace CreatePet {
        export type RequestBody = Components.Schemas.NewPet;
        namespace Responses {
            export type $201 = Components.Schemas.Pet;
            export type $400 = Components.Responses.Error;
        }
    }
    namespace DeletePet {
        namespace Parameters {
            export type Id = number;
        }
        export interface PathParameters {
            id: Parameters.Id;
        }
        namespace Responses {
            export interface $204 {
            }
            export type $404 = Components.Responses.Error;
        }
    }
    namespace GetPets {
        namespace Responses {
            export type $200 = Components.Schemas.Pet[];
        }
    }
}


export interface Operations {
  /**
   * GET /pets
   */
  ['getPets']: {
    requestBody: any;
    params: UnknownParams;
    query: UnknownParams;
    headers: UnknownParams;
    cookies: UnknownParams;
    context: Context<any, UnknownParams, UnknownParams, UnknownParams, UnknownParams>;
    response: Paths.GetPets.Responses.$200;
  }
  /**
   * POST /pets
   */
  ['createPet']: {
    requestBody: Paths.CreatePet.RequestBody;
    params: UnknownParams;
    query: UnknownParams;
    headers: UnknownParams;
    cookies: UnknownParams;
    context: Context<Paths.CreatePet.RequestBody, UnknownParams, UnknownParams, UnknownParams, UnknownParams>;
    response: Paths.CreatePet.Responses.$201 | Paths.CreatePet.Responses.$400;
  }
  /**
   * DELETE /pets/{id}
   */
  ['deletePet']: {
    requestBody: any;
    params: Paths.DeletePet.PathParameters;
    query: UnknownParams;
    headers: UnknownParams;
    cookies: UnknownParams;
    context: Context<any, Paths.DeletePet.PathParameters, UnknownParams, UnknownParams, UnknownParams>;
    response: Paths.DeletePet.Responses.$204 | Paths.DeletePet.Responses.$404;
  }
}

export type OperationContext<operationId extends keyof Operations> = Operations[operationId]["context"];
export type OperationResponse<operationId extends keyof Operations> = Operations[operationId]["response"];
export type HandlerResponse<ResponseBody, ResponseModel = Record<string, any>> = ResponseModel & { _t?: ResponseBody };
export type OperationHandlerResponse<operationId extends keyof Operations> = HandlerResponse<OperationResponse<operationId>>;
export type OperationHandler<operationId extends keyof Operations, HandlerArgs extends unknown[] = any[]> = (...params: [OperationContext<operationId>, ...HandlerArgs]) => Promise<OperationHandlerResponse<operationId>>;


export type Error = Components.Schemas.Error;
export type NewPet = Components.Schemas.NewPet;
export type Pet = Components.Schemas.Pet;
