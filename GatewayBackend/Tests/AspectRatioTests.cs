using System.Text.Json;
using Services.Services;

namespace Tests;

public class AspectRatioTests
{
    [Fact]
    public void MapsAspectRatioByPoreWithoutInventingMissingValues()
    {
        using var result = JsonDocument.Parse("""
            {"poreDescriptors":{
                "Volume":{"values":[10,20]},
                "AspectRatio":{"values":[2.5]},
                "CharacteristicLength":{"values":[8,9]}
            }}
            """);
        using var mapped = LovamapResultMapper.BuildPoreDomainMetadata(result);
        var pores = mapped!.RootElement.GetProperty("metadata");
        Assert.Equal(2.5, pores.GetProperty("0").GetProperty("aspectRatio").GetDouble());
        Assert.Equal(JsonValueKind.Null, pores.GetProperty("1").GetProperty("aspectRatio").ValueKind);
        Assert.Equal(8.0, pores.GetProperty("0").GetProperty("charLength").GetDouble());
    }
}
