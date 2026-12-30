using System.Text.Json;
using Services.Services;

namespace Tests;

public class VoxelSizeTests
{
    [Theory]
    [InlineData("0.02", 0.02)]
    [InlineData("\"1.5\"", 1.5)]
    [InlineData("2", 2.0)]
    public void ReadsSpacingWithoutTruncation(string value, double expected)
    {
        using var result = JsonDocument.Parse("{\"globalDescriptors\":{\"Dx\":" + value + "}}");
        Assert.Equal(expected, LovamapResultMapper.GetDx(result));
    }

    [Fact]
    public void MissingSpacingKeepsDefault()
    {
        using var result = JsonDocument.Parse("""{"globalDescriptors":{}}""");
        Assert.Equal(1.0, LovamapResultMapper.GetDx(result));
    }
}
