import java.net.URI;
import java.util.HashMap;
import java.util.Map;
import java.util.Set;
import org.eclipse.milo.opcua.sdk.core.AccessLevel;
import org.eclipse.milo.opcua.sdk.core.Reference;
import org.eclipse.milo.opcua.sdk.core.ValueRank;
import org.eclipse.milo.opcua.sdk.server.EndpointConfig;
import org.eclipse.milo.opcua.sdk.server.ManagedNamespaceWithLifecycle;
import org.eclipse.milo.opcua.sdk.server.OpcUaServer;
import org.eclipse.milo.opcua.sdk.server.OpcUaServerConfig;
import org.eclipse.milo.opcua.sdk.server.items.DataItem;
import org.eclipse.milo.opcua.sdk.server.items.MonitoredItem;
import org.eclipse.milo.opcua.sdk.server.nodes.UaVariableNode;
import org.eclipse.milo.opcua.stack.core.NodeIds;
import org.eclipse.milo.opcua.stack.core.security.DefaultCertificateManager;
import org.eclipse.milo.opcua.stack.core.security.MemoryCertificateQuarantine;
import org.eclipse.milo.opcua.stack.core.types.builtin.DataValue;
import org.eclipse.milo.opcua.stack.core.types.builtin.LocalizedText;
import org.eclipse.milo.opcua.stack.core.types.builtin.NodeId;
import org.eclipse.milo.opcua.stack.core.types.builtin.Variant;
import org.eclipse.milo.opcua.stack.transport.server.tcp.OpcTcpServerTransport;
import org.eclipse.milo.opcua.stack.transport.server.tcp.OpcTcpServerTransportConfig;

/** The OPC UA server that the simulator talks to. Robots have the numbers 1, 2, 3..., in the order of the layout. */
class RobotLink extends ManagedNamespaceWithLifecycle {
  private static final String NAMESPACE = "urn:warehouse:mas";
  private final Map<String, UaVariableNode> nodes = new HashMap<>();

  private RobotLink(OpcUaServer server) {
    super(server, NAMESPACE);
  }

  static RobotLink start(String address, double[][] robotStarts) throws Exception {
    URI uri = URI.create(address);
    EndpointConfig endpoint = EndpointConfig.newBuilder()
        .setBindAddress("0.0.0.0").setBindPort(uri.getPort()).setHostname(uri.getHost()).setPath(uri.getPath()).build();
    OpcUaServerConfig config = OpcUaServerConfig.builder()
        .setApplicationUri("urn:example:own-brain").setApplicationName(LocalizedText.english("Own brain"))
        .setCertificateManager(new DefaultCertificateManager(new MemoryCertificateQuarantine()))
        .setEndpoints(Set.of(endpoint)).build();
    OpcUaServer server = new OpcUaServer(config, profile ->
        new OpcTcpServerTransport(OpcTcpServerTransportConfig.newBuilder().build()));
    RobotLink link = new RobotLink(server);
    link.startup();
    for (int robot = 1; robot <= robotStarts.length; robot++) {
      double[] start = robotStarts[robot - 1];
      link.add(robot, "Location", NodeIds.Double, new Double[] {start[0], start[1], 0.0});
      link.add(robot, "Target", NodeIds.Double, new Double[] {start[0], start[1], 0.0});
      link.add(robot, "State", NodeIds.String, "");
      link.add(robot, "HasProduct", NodeIds.Boolean, false);
      link.add(robot, "BatteryLevel", NodeIds.Double, 100.0);
      link.add(robot, "Steps", NodeIds.String, new String[0]);
    }
    server.startup().get();
    return link;
  }

  private void add(int robot, String name, NodeId type, Object value) {
    String id = "Robot" + robot + "/" + name;
    UaVariableNode node = UaVariableNode.build(getNodeContext(), builder -> builder
        .setNodeId(newNodeId(id)).setBrowseName(newQualifiedName(id)).setDisplayName(LocalizedText.english(id))
        .setAccessLevel(AccessLevel.READ_WRITE).setUserAccessLevel(AccessLevel.READ_WRITE)
        .setDataType(type).setTypeDefinition(NodeIds.BaseDataVariableType)
        .setValueRank((value.getClass().isArray() ? ValueRank.OneDimension : ValueRank.Scalar).getValue())
        .build());
    node.setValue(new DataValue(new Variant(value)));
    node.addReference(new Reference(node.getNodeId(), NodeIds.Organizes, NodeIds.ObjectsFolder.expanded(), false));
    getNodeManager().addNode(node);
    nodes.put(id, node);
  }

  private void write(int robot, String name, Object value) {
    nodes.get("Robot" + robot + "/" + name).setValue(new DataValue(new Variant(value)));
  }

  /** Where the simulator says that the robot is: x and y in metres, and the heading in degrees. */
  Double[] location(int robot) {
    return (Double[]) nodes.get("Robot" + robot + "/Location").getValue().getValue().getValue();
  }

  /** The next point to drive to, in metres, and the speed in metres per second. */
  void drive(int robot, double x, double y, double speed) {
    write(robot, "Target", new Double[] {x, y, speed});
  }

  void show(int robot, String state, boolean hasProduct) {
    write(robot, "State", state);
    write(robot, "HasProduct", hasProduct);
  }

  @Override public void onDataItemsCreated(java.util.List<DataItem> items) {}
  @Override public void onDataItemsModified(java.util.List<DataItem> items) {}
  @Override public void onDataItemsDeleted(java.util.List<DataItem> items) {}
  @Override public void onMonitoringModeChanged(java.util.List<MonitoredItem> items) {}
}
