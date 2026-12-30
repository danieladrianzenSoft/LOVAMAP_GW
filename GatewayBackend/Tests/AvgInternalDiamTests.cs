using System.Text.Json;
using Services.Services;

namespace Tests;

public class AvgInternalDiamTests
{
    [Fact]
    public void MapsAvgInternalDiamByPoreWithoutInventingMissingValues()
    {
        using var result = JsonDocument.Parse("""
            {"poreDescriptors":{
                "Volume":{"values":[10,20]},
                "AvgInternalDiam":{"values":[2.5]},
                "LargestDoorDiam":{"values":[8,9]}
            }}
            """);
        using var mapped = LovamapResultMapper.BuildPoreDomainMetadata(result);
        var pores = mapped!.RootElement.GetProperty("metadata");
        Assert.Equal(2.5, pores.GetProperty("0").GetProperty("avgInternalDiam").GetDouble());
        Assert.False(pores.GetProperty("1").TryGetProperty("avgInternalDiam", out _));
        Assert.False(pores.GetProperty("0").TryGetProperty("avgDoorDiam", out _));
    }
}
