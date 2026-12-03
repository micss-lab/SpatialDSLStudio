using System;
using System.Net;
using System.Net.Sockets;
using System.Threading;
using System.Threading.Tasks;
using Opc.Ua;
using Opc.Ua.Bindings;

namespace SpatialDsl.OpcUaClient
{
    /// <summary>
    /// The library's opc.tcp channel, connecting to an IP address instead of a host
    /// name. Unity's Mono runtime does not implement Socket.ConnectAsync for a
    /// DnsEndPoint, which the library's own TcpMessageSocket uses, so this looks up
    /// the host's addresses itself and hands the connected socket to TcpMessageSocket.
    /// </summary>
    internal sealed class AddressTcpChannelFactory : ITransportChannelFactory
    {
        public string UriScheme => Utils.UriSchemeOpcTcp;

        public ITransportChannel Create(ITelemetryContext telemetry) =>
            new UaSCUaBinaryTransportChannel(new AddressTcpSocketFactory(telemetry), telemetry);
    }

    internal sealed class AddressTcpSocketFactory : IMessageSocketFactory
    {
        private readonly ITelemetryContext telemetry;

        public AddressTcpSocketFactory(ITelemetryContext telemetry)
        {
            this.telemetry = telemetry;
        }

        public string Implementation => "UA-TCP";

        public IMessageSocket Create(IMessageSink sink, BufferManager bufferManager, int receiveBufferSize) =>
            new AddressTcpSocket(sink, bufferManager, receiveBufferSize, telemetry);
    }

    internal sealed class AddressTcpSocket : IMessageSocket
    {
        private readonly BufferManager bufferManager;
        private readonly int receiveBufferSize;
        private readonly ITelemetryContext telemetry;
        private IMessageSink sink;
        private TcpMessageSocket connected;

        public AddressTcpSocket(IMessageSink sink, BufferManager bufferManager, int receiveBufferSize, ITelemetryContext telemetry)
        {
            this.sink = sink;
            this.bufferManager = bufferManager;
            this.receiveBufferSize = receiveBufferSize;
            this.telemetry = telemetry;
        }

        public int Handle => connected?.Handle ?? -1;
        public EndPoint LocalEndpoint => connected?.LocalEndpoint;
        public EndPoint RemoteEndpoint => connected?.RemoteEndpoint;
        public TransportChannelFeatures MessageSocketFeatures => TransportChannelFeatures.ReverseConnect | TransportChannelFeatures.Reconnect;

        public async Task ConnectAsync(Uri endpointUrl, CancellationToken ct = default)
        {
            if (connected != null) throw new InvalidOperationException("The socket is already connected.");
            var port = endpointUrl.Port is > 0 and <= ushort.MaxValue ? endpointUrl.Port : Utils.UaTcpDefaultPort;
            SocketException failure = null;
            foreach (var address in await Dns.GetHostAddressesAsync(endpointUrl.IdnHost.Trim('[', ']')).ConfigureAwait(false))
            {
                var socket = new Socket(address.AddressFamily, SocketType.Stream, ProtocolType.Tcp)
                {
                    NoDelay = true,
                    LingerState = new LingerOption(true, 5),
                };
                try
                {
                    await socket.ConnectAsync(new IPEndPoint(address, port)).ConfigureAwait(false);
                    ct.ThrowIfCancellationRequested();
                    connected = new TcpMessageSocket(sink, socket, bufferManager, receiveBufferSize, telemetry);
                    return;
                }
                catch (SocketException error)
                {
                    socket.Dispose();
                    failure = error;
                }
                catch
                {
                    socket.Dispose();
                    throw;
                }
            }
            throw failure ?? new SocketException((int)SocketError.HostNotFound);
        }

        public void Close() => connected?.Close();

        public void ReadNextMessage() => Connected.ReadNextMessage();

        public void ChangeSink(IMessageSink newSink)
        {
            sink = newSink;
            connected?.ChangeSink(newSink);
        }

        public bool Send(IMessageSocketAsyncEventArgs args) => Connected.Send(args);

        public IMessageSocketAsyncEventArgs MessageSocketEventArgs() => new TcpMessageSocketAsyncEventArgs();

        public void Dispose() => connected?.Dispose();

        private TcpMessageSocket Connected => connected ?? throw new InvalidOperationException("The socket is not connected.");
    }
}
