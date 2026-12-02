import Foundation
import RealityKit

// Loads each .usdz with RealityKit, the framework behind AR Quick Look, and
// prints one JSON line per file: model parts, bounds in metres, animation clips
// on the root and the names of the entities that carry their own clips.
@MainActor func check(_ path: String) async -> [String: Any] {
    do {
        let entity = try await Entity(contentsOf: URL(fileURLWithPath: path))
        var parts = 0
        var animatedEntities: [String] = []
        func walk(_ node: Entity) {
            if node.components[ModelComponent.self] != nil { parts += 1 }
            if node !== entity && !node.availableAnimations.isEmpty { animatedEntities.append(node.name) }
            node.children.forEach(walk)
        }
        walk(entity)
        let size = entity.visualBounds(relativeTo: nil).extents
        return [
            "path": path,
            "parts": parts,
            "size": [size.x, size.y, size.z].map { Double($0) },
            "clipSeconds": entity.availableAnimations.map { $0.definition.duration },
            "animatedEntities": animatedEntities,
        ]
    } catch {
        return ["path": path, "error": "\(error)"]
    }
}

@main struct Main {
    static func main() async {
        for path in CommandLine.arguments.dropFirst() {
            let result = await check(path)
            let data = try! JSONSerialization.data(withJSONObject: result)
            print(String(data: data, encoding: .utf8)!)
        }
    }
}
