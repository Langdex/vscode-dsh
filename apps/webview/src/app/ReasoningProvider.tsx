import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactElement,
  type ReactNode,
} from 'react'
import { readReasoningLevel, rememberReasoningLevel, type ReasoningLevel } from './reasoning-preference.js'

interface ReasoningPreference {
  readonly reasoning: ReasoningLevel
  readonly setReasoning: (level: ReasoningLevel) => void
}
const ReasoningContext = createContext<ReasoningPreference | undefined>(undefined)

export function ReasoningProvider(props: { readonly children: ReactNode }): ReactElement {
  const [reasoning, updateReasoning] = useState(readReasoningLevel)
  const setReasoning = useCallback((level: ReasoningLevel): void => {
    rememberReasoningLevel(level)
    updateReasoning(level)
  }, [])
  const value = useMemo(() => ({ reasoning, setReasoning }), [reasoning, setReasoning])
  return <ReasoningContext.Provider value={value}>{props.children}</ReasoningContext.Provider>
}

export function useReasoningPreference(): ReasoningPreference | undefined {
  return useContext(ReasoningContext)
}
