"use client";

import { createContext, useContext } from "react";

const ViewerContext = createContext(true);
export const ViewerProvider = ViewerContext.Provider;

/**
 * Whether the person may change this business's books, as the shell knows it from their role. It only decides what is
 * offered: the server authorises every request. Outside a business (or a shell) nothing is hidden.
 */
export function useCanEdit(): boolean {
  return useContext(ViewerContext);
}
