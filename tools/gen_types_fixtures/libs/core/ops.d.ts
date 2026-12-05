declare const cppgcBrand: unique symbol;

export interface ConnResource { readonly [cppgcBrand]: "ConnResource" }
export interface EndpointResource { readonly [cppgcBrand]: "EndpointResource" }
