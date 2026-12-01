namespace Infrastructure.DTOs
{
	public class MoveScaffoldToGroupDto
	{
		public int TargetScaffoldGroupId { get; set; }
	}

	public class ScaffoldGroupVisibilityUpdateDto
	{
		public bool IsPublic { get; set; }
	}

	public class ScaffoldGroupDetailsUpdateDto
	{
		// Null fields are left unchanged.
		public string? Name { get; set; }
		public bool? IsSimulated { get; set; }
		public List<string>? Tags { get; set; }
	}
}
