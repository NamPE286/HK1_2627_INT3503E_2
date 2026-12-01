export default function gatewayPlugin() {
    return {
        id: "gateway",
        decorators: {
            oas3: {
                "normalize-gateway-root": () => ({
                    Root: {
                        leave(root) {
                            root.servers = [
                                {
                                    url: "https://soan-luat-soa-backend.nampe.workers.dev",
                                    description: "Cloudflare Workers Production API Gateway",
                                },
                                {
                                    url: "http://localhost:8080",
                                    description: "Local API Gateway",
                                },
                            ];
                            root.security = [{ BearerAuth: [] }];

                            if (Array.isArray(root.tags)) {
                                root.tags = root.tags.filter((tag) => tag?.name !== "Internal");
                            }
                        },
                    },
                    PathItem: {
                        leave(pathItem) {
                            if ("servers" in pathItem) {
                                delete pathItem.servers;
                            }
                        },
                    },
                    Operation: {
                        leave(operation) {
                            if ("servers" in operation) {
                                delete operation.servers;
                            }
                        },
                    },
                }),
            },
        },
    };
}
