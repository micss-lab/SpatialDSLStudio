import { Metamodel, Model } from '../../models/types';

/** What each tab of the Behaviours page gets. */
export interface BehaviourTabProps {
  projectId: string;
  metamodel: Metamodel;
  /** Not set when the project has no model of the language. */
  model?: Model;
  /** All models of the language in this project. */
  models?: Model[];
  /** The user may change the language: `metamodel.update`. */
  canEditLanguage: boolean;
  /** The user may change the model: `model.update`. */
  canEditModel: boolean;
  /** Call this after a tab changed the metamodel, the model or the views, so that the page reads them again. */
  onChanged: () => void;
  /** Opens another tab of the page. */
  onOpenTab: (tab: BehaviourTab) => void;
}

export type BehaviourTab = 'language' | 'behaviours' | 'analysis';
