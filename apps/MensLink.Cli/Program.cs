using MensLink.Core;
using MensLink.Sqlite;

Console.OutputEncoding = new System.Text.UTF8Encoding(false);
Console.InputEncoding = new System.Text.UTF8Encoding(false);
try
{
    if (args.Length == 0 || args[0] == "help")
    {
        Console.WriteLine("MensLink development: init | preview | import | status | search | fetch | withdraw | knowledge (--request -) | serve (--data-root required). prepare-selection | verify-selection use --request - and JSON stdin, without a database. collection uses --data-root and --request - to manage a private source list. No installation or automatic host configuration.");
        return 0;
    }
    string command = args[0];
    var options = new Dictionary<string, string>(StringComparer.Ordinal);
    for (int i = 1; i < args.Length; i++)
    {
        string name = args[i];
        if (name == "--allow-agent") { if (!options.TryAdd(name, "true")) throw new ContractException("invalid_argument"); continue; }
        if (!name.StartsWith("--") || i + 1 >= args.Length || args[i + 1].StartsWith("--") || !options.TryAdd(name, args[++i]))
            throw new ContractException("invalid_argument");
    }
    string Required(string key) => options.TryGetValue(key, out string? value) ? value : throw new ContractException("invalid_argument");
    string[] allowed = command switch
    {
        "init" or "status" or "serve" or "collection-worker" => ["--data-root"],
        "preview" => ["--data-root", "--root", "--file"],
        "prepare-selection" or "verify-selection" or "organization-proposal" => ["--request"],
        "collection" or "refinement" or "collection-queue" or "collection-read" or "collection-relink" or "favorites" or "favorite-sync" or "backup" or "memory" or "catalog" or "knowledge" => ["--data-root", "--request"],
        "import" => ["--data-root", "--manifest", "--allow-agent"],
        "search" => ["--data-root", "--query", "--max-chars"],
        "fetch" => ["--data-root", "--source-id", "--revision-id", "--chunk-id", "--max-chars"],
        "withdraw" => ["--data-root", "--source-id"],
        _ => throw new ContractException("invalid_argument")
    };
    if (options.Keys.Any(key => !allowed.Contains(key))) throw new ContractException("invalid_argument");
    if (command is "prepare-selection" or "verify-selection" or "collection" or "organization-proposal" or "refinement" or "collection-queue" or "collection-read" or "collection-relink" or "favorites" or "favorite-sync" or "backup" or "memory" or "catalog" or "knowledge")
    {
        // 请求只走 stdin，不在命令行或临时文件留下私人路径与正文。
        if (Required("--request") != "-") throw new ContractException("invalid_argument");
        int requestLimit = command == "favorite-sync" ? FavoriteSyncRules.MaxRequestBytes : command is "collection" or "organization-proposal" or "refinement" or "collection-queue" or "memory" or "catalog" or "knowledge" ? 6 * 1024 * 1024 : 128 * 1024;
        var request = new char[requestLimit + 1];
        int count = 0, read;
        while (count < request.Length && (read = Console.In.Read(request, count, request.Length - count)) > 0) count += read;
        if (count > requestLimit) throw new ContractException("invalid_argument");
        string json = new(request, 0, count);
        if (command == "favorite-sync" && System.Text.Encoding.UTF8.GetByteCount(json) > FavoriteSyncRules.MaxRequestBytes) throw new ContractException("favorite_sync_batch_limit");
        if (command == "knowledge")
        {
            var local = new Catalog(Required("--data-root"));
            var input = Wire.Parse<KnowledgeRequest>(json);
            var result = input.Action=="probe" ? Wire.Parse<System.Text.Json.JsonElement>(await local.Probe(input.Id)) : local.Knowledge(input);
            Console.WriteLine(Wire.Serialize(result));
            if (result is System.Text.Json.JsonElement value && value.TryGetProperty("error",out _)) return 2;
        }
        else if (command == "collection") Console.WriteLine(Wire.Serialize(new CollectionStore(Required("--data-root")).Execute(Wire.Parse<CollectionRequest>(json))));
        else if (command == "collection-queue") Console.WriteLine(Wire.Serialize(new CollectionQueueStore(Required("--data-root")).Execute(Wire.Parse<CollectionQueueRequest>(json))));
        else if (command == "collection-read") Console.WriteLine(Wire.Serialize(new CollectionReadStore(Required("--data-root")).Execute(Wire.Parse<CollectionReadRequest>(json))));
        else if (command == "collection-relink") Console.WriteLine(Wire.Serialize(new CollectionRelinkStore(Required("--data-root")).Execute(Wire.Parse<CollectionRelinkRequest>(json))));
        else if (command == "favorite-sync") Console.WriteLine(Wire.Serialize(new Catalog(Required("--data-root")).FavoriteSync(Wire.Parse<FavoriteSyncRequest>(json))));
        else if (command == "favorites") Console.WriteLine(Wire.Serialize(new Catalog(Required("--data-root")).Favorites(Wire.Parse<FavoriteRequest>(json))));
        else if (command == "backup") Console.WriteLine(Wire.Serialize(new CatalogBackup(Required("--data-root")).Execute(Wire.Parse<BackupRequest>(json))));
        else if (command == "refinement") Console.WriteLine(Wire.Serialize(new RefinementStore(Required("--data-root")).Execute(Wire.Parse<RefinementRequest>(json))));
        else if (command == "catalog")
        {
            var result=new Catalog(Required("--data-root")).Manage(Wire.Parse<CatalogRequest>(json));
            Console.WriteLine(Wire.Serialize(result));
            if(result is System.Text.Json.JsonElement value && value.TryGetProperty("error",out _)) return 2;
        }
        else if (command == "memory") Console.WriteLine(Wire.Serialize(new MemoryStore(Required("--data-root")).Execute(Wire.Parse<MemoryRequest>(json))));
        else if (command == "organization-proposal") Console.WriteLine(Wire.Serialize(ScenarioOrganizationProvider.Propose(Wire.Parse<OrganizationRequest>(json))));
        else if (command == "prepare-selection") Console.WriteLine(Wire.Serialize(SelectionPreparation.Prepare(Wire.Parse<SelectionRequest>(json))));
        else { SelectionPreparation.Verify(Wire.Parse<VerifySelection>(json)); Console.WriteLine("{\"verified\":true}"); }
        return 0;
    }
    var catalog = new Catalog(Required("--data-root"));
    switch (command)
    {
        case "init": Console.WriteLine(Wire.Serialize(new { library_id = catalog.Initialize(), schema = "p1-v1" })); break;
        case "preview": Console.WriteLine(Wire.Serialize(TextFiles.Preview(Required("--root"), Required("--file")))); break;
        case "import":
            var preview = Wire.Parse<ImportPreview>(File.ReadAllText(Required("--manifest"), System.Text.Encoding.UTF8));
            Console.WriteLine(Wire.Serialize(catalog.Import(preview, options.ContainsKey("--allow-agent")))); break;
        case "withdraw": catalog.Withdraw(Required("--source-id")); Console.WriteLine("{\"withdrawn\":true}"); break;
        case "collection-worker":
            Console.WriteLine(Wire.Serialize(new { prepared_jobs = new CollectionReadStore(Required("--data-root")).Drain(), vault_writes = 0 }));
            break;
        case "serve":
            using (var cancellation = new CancellationTokenSource())
            {
                Console.CancelKeyPress += (_, e) => { e.Cancel = true; cancellation.Cancel(); };
                Console.Error.WriteLine($"MensLink read host: {catalog.LibraryId}; development build; Ctrl+C to stop.");
                try { await ReadPipe.Serve(catalog.LibraryId, request => catalog.Read(request), cancellation.Token); }
                catch (OperationCanceledException) { }
            }
            break;
        default:
            int budget = 6000;
            if (options.TryGetValue("--max-chars", out string? b))
            {
                if (!int.TryParse(b, out budget)) throw new ContractException("invalid_argument");
            }
            var request = new ReadRequest(command, catalog.LibraryId,
                Query: options.GetValueOrDefault("--query"), SourceId: options.GetValueOrDefault("--source-id"),
                RevisionId: options.GetValueOrDefault("--revision-id"), ChunkId: options.GetValueOrDefault("--chunk-id"), MaxChars: budget);
            string result = catalog.Read(request, agent: false);
            Console.WriteLine(result);
            using (var document = System.Text.Json.JsonDocument.Parse(result))
                if (document.RootElement.TryGetProperty("error", out _)) return 2;
            break;
    }
    return 0;
}
catch (Exception error) when (error is ContractException or System.Text.Json.JsonException or IOException or UnauthorizedAccessException or ArgumentException or Microsoft.Data.Sqlite.SqliteException)
{
    Console.WriteLine(Wire.Serialize(Wire.Error(error is ContractException ce ? ce.Code : "operation_failed")));
    return 2;
}
