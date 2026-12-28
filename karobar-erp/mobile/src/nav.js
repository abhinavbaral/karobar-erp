import { createContext, useContext } from 'react'
// push(name, props) opens a page over the tab; pop() goes back; goTab(id) switches tab
export const NavCtx = createContext(null)
export const useNav = () => useContext(NavCtx)
