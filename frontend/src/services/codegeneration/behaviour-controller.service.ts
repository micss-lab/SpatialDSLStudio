import controllerProject from '../../examples/data/behaviour-controller-project.json';
import { CodeGenerationProject, Metamodel } from '../../models/types';
import { behaviourLanguage } from '../behaviour/behaviour-net';
import { importedLibraryOf } from '../libraries';
import { codegenProjectCrudService } from './codegen-project-crud.service';

/** True when a class of the metamodel itself extends BehaviourOwner of the Behaviour library. */
export function hasBehaviours(metamodel: Metamodel): boolean {
  const language = behaviourLanguage(metamodel);
  return language.importsLibrary && metamodel.classes.some(metaClass => (
    !importedLibraryOf(metamodel, metaClass.id) && (language.roles[metaClass.id] || []).indexOf('BehaviourOwner') >= 0
  ));
}

/** Adds the ready project that runs the behaviours of a model in Python, for the models of one metamodel. Rejects when Studio cannot save it. */
export async function addBehaviourController(metamodel: Metamodel): Promise<CodeGenerationProject> {
  const names = codegenProjectCrudService.getProjectsByMetamodelId(metamodel.id).map(project => project.name);
  let name = controllerProject.name;
  for (let count = 2; names.indexOf(name) >= 0; count += 1) name = `${controllerProject.name} ${count}`;
  // The import gives the project and the templates new IDs, and each template the target of the project.
  return codegenProjectCrudService.importAndSaveProject({ ...controllerProject, name, targetMetamodelId: metamodel.id });
}
