using System;
using System.Linq;
using System.Threading.Tasks;
using Opc.Ua;
using Opc.Ua.Bindings;
using Opc.Ua.Client;

namespace SpatialDsl.OpcUaClient
{
    /// <summary>
    /// Talks to warehouse_brain.py over OPC UA, with the node contract of
    /// examples/omniverse-assets/warehouse_sim/README.md: Robot{n}/Location is
    /// written; Target, State, HasProduct, BatteryLevel and Steps are read.
    /// </summary>
    public sealed class WarehouseBrainClient : IDisposable
    {
        public const string NamespaceUri = "urn:warehouse:mas";
        private static readonly string[] CommandNodes = { "Target", "State", "HasProduct", "BatteryLevel", "Steps" };

        private readonly ISession session;
        private readonly NodeId[] locations;
        private readonly ReadValueIdCollection commandReads;

        private WarehouseBrainClient(ISession session, int robotCount)
        {
            this.session = session;
            var namespaceIndex = session.NamespaceUris.GetIndex(NamespaceUri);
            if (namespaceIndex < 0)
            {
                throw new InvalidOperationException("The OPC UA server does not host the warehouse controller namespace " + NamespaceUri);
            }
            NodeId Node(int robot, string name) => new NodeId("Robot" + (robot + 1) + "/" + name, (ushort)namespaceIndex);
            locations = Enumerable.Range(0, robotCount).Select(robot => Node(robot, "Location")).ToArray();
            commandReads = new ReadValueIdCollection(Enumerable.Range(0, robotCount).SelectMany(robot =>
                CommandNodes.Select(name => new ReadValueId { NodeId = Node(robot, name), AttributeId = Attributes.Value })));
        }

        public int RobotCount => locations.Length;

        /// <summary>Connects without security, as the controller's server runs on the same machine.</summary>
        public static WarehouseBrainClient Connect(string endpointUrl, int robotCount, int timeoutMs)
        {
            ((ITransportBindings<ITransportChannelFactory>)TransportBindings.Channels).SetBinding(new AddressTcpChannelFactory());
            var configuration = new ApplicationConfiguration
            {
                ApplicationName = "SpatialDSL Unity warehouse",
                ApplicationUri = "urn:spatialdsl:unity-warehouse",
                ApplicationType = ApplicationType.Client,
                SecurityConfiguration = new SecurityConfiguration
                {
                    ApplicationCertificate = new CertificateIdentifier(),
                    AutoAcceptUntrustedCertificates = true,
                },
                TransportQuotas = new TransportQuotas { OperationTimeout = timeoutMs },
                ClientConfiguration = new ClientConfiguration { DefaultSessionTimeout = 60000 },
            };
            var endpoint = Wait(() => CoreClientUtils.SelectEndpointAsync(configuration, endpointUrl, false, timeoutMs, null));
            var session = Wait(() => new DefaultSessionFactory(telemetry: null).CreateAsync(
                configuration,
                new ConfiguredEndpoint(null, endpoint, EndpointConfiguration.Create(configuration)),
                false, "SpatialDSL Unity warehouse", 60000, new UserIdentity(new AnonymousIdentityToken()), null));
            return new WarehouseBrainClient(session, robotCount);
        }

        /// <summary>
        /// Writes every robot's [x, y, headingDeg] (three values per robot, in
        /// controller order) and fills in the controller's latest command for each:
        /// [x, y, speed] targets, state, whether it carries a product, battery level,
        /// and its window of fired behaviour steps (JSON object strings, oldest first).
        /// </summary>
        public void Exchange(double[] locations, double[] targets, string[] states, bool[] products, double[] batteries,
            string[][] steps)
        {
            var writes = new WriteValueCollection(this.locations.Select((node, robot) => new WriteValue
            {
                NodeId = node,
                AttributeId = Attributes.Value,
                Value = new DataValue(new Variant(new[] { locations[robot * 3], locations[robot * 3 + 1], locations[robot * 3 + 2] })),
            }));
            var written = Wait(() => session.WriteAsync(null, writes, default));
            var failed = written.Results.FirstOrDefault(StatusCode.IsBad);
            if (StatusCode.IsBad(failed)) throw new ServiceResultException(failed);

            var values = Wait(() => session.ReadAsync(null, 0, TimestampsToReturn.Neither, commandReads, default)).Results;
            for (var robot = 0; robot < RobotCount; robot++)
            {
                var target = values[robot * CommandNodes.Length].Value as double[];
                targets[robot * 3] = target?[0] ?? locations[robot * 3];
                targets[robot * 3 + 1] = target?[1] ?? locations[robot * 3 + 1];
                targets[robot * 3 + 2] = target?[2] ?? 0.0;
                states[robot] = values[robot * CommandNodes.Length + 1].Value as string;
                products[robot] = values[robot * CommandNodes.Length + 2].Value as bool? ?? false;
                batteries[robot] = Convert.ToDouble(values[robot * CommandNodes.Length + 3].Value ?? 0.0);
                steps[robot] = values[robot * CommandNodes.Length + 4].Value as string[] ?? Array.Empty<string>();
            }
        }

        public void Dispose()
        {
            Wait(() => session.CloseAsync());
            session.Dispose();
        }

        /// <summary>Runs a call on the thread pool, so blocking on it from Unity's main thread cannot deadlock.</summary>
        private static T Wait<T>(Func<Task<T>> call) => Task.Run(call).GetAwaiter().GetResult();

        private static T Wait<T>(Func<ValueTask<T>> call) => Task.Run(async () => await call()).GetAwaiter().GetResult();
    }
}
